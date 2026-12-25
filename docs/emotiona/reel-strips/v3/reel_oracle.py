"""Reel math reference independent of the application and the Rust study."""

from collections import Counter
from fractions import Fraction as Q
from functools import lru_cache
from hashlib import sha256
from itertools import product
from math import comb, gcd, prod
from struct import pack

from contract_support import VERSIONS, grid_rules, legacy

ContractError, require, rat = legacy.ContractError, legacy.require, legacy.rat
BASE_SEED = 20_261_215
SAMPLE_SIZE = 65_536
TRIAL_SIZE = 4_096
MAX_CANDIDATES = 16
U64 = 1 << 64
EXACT_WORK = 20_000_000
EXACT_STATES = 250_000
STORAGE = 72 * 1024 * 1024
WORK = 250_000_000


def message(domain, seed, lane, attempt):
    return b"emotiona-reel-v" + pack(">BBQI", 1, domain, seed, lane) + attempt.to_bytes(3, "big")


def digest(domain, seed, lane, attempt):
    return sha256(message(domain, seed, lane, attempt)).digest()


def ticket(bound, words):
    for attempt, word in enumerate(words):
        if attempt == 8:
            break
        high, low = divmod(word * bound, U64)
        if low >= U64 % bound:
            return high, attempt
    raise ContractError("retry_exhausted", None)


def draw(domain, seed, lane, bound):
    words = (int.from_bytes(digest(domain, seed, lane, attempt)[:8], "big") for attempt in range(8))
    return ticket(bound, words)[0]


def stops(lengths, domain, seed):
    return tuple(draw(domain, seed, lane, size) for lane, size in enumerate(lengths))


def windows(strip, rows):
    return Counter(tuple(strip[(stop + row) % len(strip)] for row in range(rows))
                   for stop in range(len(strip)))


def validate_model(model, prefix="/model"):
    x, r = model["columns"], model["rows"]
    syms, strips = model["symbols"], model["strips"]
    rules = model["rules"]
    lines = rules["mode"] == "lines"
    maximum = x if lines else x * r
    require(3 <= x * r <= 40 and (not lines or x >= 3), "invalid_model", prefix)
    ids = [s["id"] for s in syms]
    names = [s["name"] for s in syms]
    require(ids == sorted(set(ids)) and len(set(names)) == len(names)
            and all(name and name == name.strip() for name in names),
            "invalid_model", prefix + "/symbols")
    require(len(strips) == x, "invalid_model", prefix + "/strips")
    for reel, strip in enumerate(strips):
        require(r <= len(strip) <= 256, "invalid_model", f"{prefix}/strips/{reel}")
        for stop, symbol in enumerate(strip):
            require(0 <= symbol < len(syms), "invalid_model", f"{prefix}/strips/{reel}/{stop}")
    for i, symbol in enumerate(syms):
        tiers = symbol["tiers"]
        counts = [tier["count"] for tier in tiers]
        awards = [tier["award"] for tier in tiers]
        require(counts == sorted(set(counts)) and all(3 <= n <= maximum for n in counts)
                and awards == sorted(awards), "invalid_model", f"{prefix}/symbols/{i}/tiers")
    tiers = [tier["award"] for symbol in syms for tier in symbol["tiers"]]
    require(tiers, "invalid_model", prefix + "/symbols")
    if lines:
        paths = rules["paths"]
        require(all(len(p) == x and all(0 <= row < r for row in p) for p in paths)
                and len(set(map(tuple, paths))) == len(paths), "invalid_model", prefix + "/rules/paths")
        max_award = len(paths) * max(tiers)
    else:
        max_award = sum(s["tiers"][-1]["award"] for s in syms if s["tiers"])
    key_bound = 1 + max_award // gcd(*tiers)
    require(key_bound <= 1024, "model_limit", prefix)
    return key_bound


def convolve(left, right):
    result = Counter()
    for a, an in left.items():
        for b, bn in right.items():
            if isinstance(a, tuple):
                result[tuple(x + y for x, y in zip(a, b))] += an * bn
            else:
                result[a + b] += an * bn
    return result


class Reels(legacy.Evaluator):
    """Reuse the independent v2 grid rule evaluator with correlated reel cells."""

    def __init__(self, model):
        self.model = model
        self.syms = model["symbols"]
        self.x, self.rows, self.cells = grid_rules.geometry(model)
        self.rules = model["rules"]
        self.paths = [tuple(row * self.x + col for col, row in enumerate(path))
                      for path in self.rules.get("paths", [])]
        self.stakes = len(self.paths) or 1
        limit = self.x if self.paths else self.cells
        self.awards = []
        for symbol in self.syms:
            by_count = [(0, 0)] * (limit + 1)
            for tier in symbol["tiers"]:
                for count in range(tier["count"], limit + 1):
                    by_count[count] = tier["award"], tier["count"]
            self.awards.append(tuple(by_count))
        self.edge = lru_cache(maxsize=4096)(
            lambda path: grid_rules.best_edge(
                path, self.awards, self.rules["direction"]))
        self.strips = model["strips"]
        self.lengths = tuple(map(len, self.strips))
        self.denominator = prod(self.lengths)

    def grid(self, indices):
        return tuple(strip[(stop + row) % size]
                     for row in range(self.rows)
                     for strip, stop, size in zip(self.strips, indices, self.lengths))

    def window_groups(self):
        return [windows(strip, self.rows) for strip in self.strips]

    def work_costs(self):
        x, s, paths = self.x, len(self.syms), len(self.paths)
        if not paths:
            evaluation = 2 * self.cells + 16
            marginal = s * x * (256 * self.rows + 41 * (self.rows + 1))
        elif self.rules["direction"] == "both":
            evaluation = self.cells + 2 * x * paths
            marginal = 16 * x * (s + s * s * (x - 1)**2)
        else:
            evaluation = self.cells + x * paths
            marginal = 16 * x * s * x
        return evaluation, marginal

    def forecast_reserve(self):
        evaluation, marginal = self.work_costs()
        return marginal + max(EXACT_WORK, SAMPLE_SIZE * (evaluation + 8 * self.x))

    def admission(self, key_bound, budget=0, pool=0, search=False, extra_forecasts=0, extra_work=0):
        groups = self.window_groups()
        x = self.x
        evaluation, marginal = self.work_costs()
        trial_grids = TRIAL_SIZE * MAX_CANDIDATES if search else 0
        common_bytes = 128 * 256 * x + 512 * key_bound + (64 * TRIAL_SIZE if search else 0)
        common_bytes += 2 * budget + 8 * min(budget, pool)
        require(common_bytes <= STORAGE, "model_limit", "/model")

        def eligible(states, work, table_bytes):
            return states <= EXACT_STATES and work <= EXACT_WORK and common_bytes + table_bytes <= STORAGE

        states = prod(map(len, groups))
        grouped_work = states * (evaluation + x)
        exact = []
        if eligible(states, grouped_work, 0):
            exact.append((grouped_work, "grouped"))
        if not self.paths:
            active = set()
            bound = peak = live = 1
            transitions = 0
            for i, (strip, group) in enumerate(zip(self.strips, groups), start=1):
                active.update(strip)
                expanded = bound * len(group)
                transitions += expanded
                next_bound = min(expanded, comb(i * self.rows + len(active) - 1, len(active) - 1))
                peak, live = max(peak, next_bound), max(live, bound + next_bound)
                bound = next_bound
            count_work = 16 * (transitions + bound)
            if eligible(peak, count_work, 128 * live):
                exact.append((count_work, "counts"))
        draw_work = evaluation + 8 * x
        ordinary_work, method = min(exact, default=(SAMPLE_SIZE * draw_work, "sampled"))
        work = ordinary_work + marginal + (trial_grids + budget) * draw_work
        extra_forecasts += 2 if search else 0
        work += extra_forecasts * self.forecast_reserve() + extra_work
        require(work <= WORK, "model_limit", "/model")
        return method, groups

    def grouped(self, groups):
        for chosen in product(*(group.items() for group in groups)):
            column_windows, multiplicities = zip(*chosen)
            cells = tuple(symbol for row in zip(*column_windows) for symbol in row)
            yield cells, prod(multiplicities)

    def counts(self, groups):
        n = len(self.syms)
        states = {tuple([0] * n): 1}
        for group in groups:
            reel = Counter()
            for window, mass in group.items():
                reel[tuple(window.count(s) for s in range(n))] += mass
            states = convolve(states, reel)
        return self.count_awards(states)

    def count_awards(self, states):
        histogram = Counter()
        for counts, mass in states.items():
            raw = sum(self.awards[s][count][0] for s, count in enumerate(counts))
            histogram[raw] += mass
        return histogram

    def line_marginal(self):
        """Partition a single path by its two maximal edge runs."""
        frequencies = list(map(Counter, self.strips))
        n = len(self.syms)
        x = self.x
        wins = Counter()
        direction = self.rules["direction"]
        for symbol in range(n):
            award, threshold = self.awards[symbol][x]
            wins[symbol, threshold, award] += prod(reel[symbol] for reel in frequencies)
        if direction != "both":
            if direction == "right":
                frequencies.reverse()
            lengths = self.lengths if direction == "left" else self.lengths[::-1]
            for symbol in range(n):
                for count in range(3, x):
                    award, threshold = self.awards[symbol][count]
                    mass = prod(f[symbol] for f in frequencies[:count])
                    mass *= (lengths[count] - frequencies[count][symbol]) * prod(lengths[count + 1:])
                    wins[symbol, threshold, award] += mass
            return wins

        for left, right in product(range(n), repeat=2):
            for a in range(1, x):
                for b in range(1, x - a + 1):
                    gap = x - a - b
                    if gap == 0:
                        middle = int(left != right)
                    elif gap == 1:
                        middle = self.lengths[a] - sum(frequencies[a][s] for s in {left, right})
                    else:
                        end = x - b - 1
                        middle = (self.lengths[a] - frequencies[a][left])
                        middle *= (self.lengths[end] - frequencies[end][right]) * prod(self.lengths[a + 1:end])
                    left_award, left_tier = self.awards[left][a]
                    right_award, right_tier = self.awards[right][b]
                    edge = [(a, left_award, 1, left, left_tier), (b, right_award, 0, right, right_tier)]
                    paying = [winner for winner in edge if winner[1]]
                    if middle and paying:
                        _, award, _, symbol, tier = max(paying)
                        left_mass = prod(f[left] for f in frequencies[:a])
                        right_mass = prod(f[right] for f in frequencies[x-b:])
                        wins[symbol, tier, award] += left_mass * right_mass * middle
        return wins

    def marginal(self, groups):
        if self.paths:
            wins = self.line_marginal()
        else:
            wins = Counter()
            for symbol, awards in enumerate(self.awards):
                counts = {0: 1}
                for group in groups:
                    reel = Counter()
                    for window, mass in group.items():
                        reel[window.count(symbol)] += mass
                    counts = convolve(counts, reel)
                for count, mass in counts.items():
                    award, threshold = awards[count]
                    wins[symbol, threshold, award] += mass
        mean = Q(sum(award * mass for (_, _, award), mass in wins.items()), self.denominator)
        reached = {(symbol, tier) for (symbol, tier, award), mass in wins.items() if award and mass}
        unreachable = [dict(symbolId=s["id"], count=tier["count"])
                       for i, s in enumerate(self.syms) for tier in s["tiers"]
                       if (i, tier["count"]) not in reached]
        return mean, unreachable

    def histogram(self, grid_masses):
        returns = Counter()
        multiple = 0
        for cells, mass in grid_masses:
            if self.paths:
                awards = [self.edge(tuple(cells[i] for i in path)) for path in self.paths]
                paid = [winner[1] for winner in awards if winner]
                raw = sum(paid)
                if len(paid) >= 2:
                    multiple += mass
            else:
                raw = self.raw(cells)
            returns[raw] += mass
        return returns, multiple


@lru_cache(maxsize=8)
def shared_stops(lengths, domain, size):
    return tuple(stops(lengths, domain, seed) for seed in range(BASE_SEED, BASE_SEED + size))


@lru_cache(maxsize=32)
def _forecast(model_json):
    model = legacy.json.loads(model_json)
    key_bound = validate_model(model)
    reels = Reels(model)
    method, groups = reels.admission(key_bound)
    expected, unreachable = reels.marginal(groups)
    if method == "counts":
        histogram, multiple = reels.counts(groups), 0
    elif method == "grouped":
        histogram, multiple = reels.histogram(reels.grouped(groups))
    else:
        positions = shared_stops(reels.lengths, 1, SAMPLE_SIZE)
        histogram, multiple = reels.histogram((reels.grid(index), 1) for index in positions)
    exact = method != "sampled"
    denominator = reels.denominator if exact else SAMPLE_SIZE
    assert sum(histogram.values()) == denominator
    if exact:
        assert expected == Q(sum(raw * mass for raw, mass in histogram.items()), denominator * reels.stakes)
    histogram.setdefault(0, 0)
    return dict(versions=VERSIONS, method="exact" if exact else "estimated",
                algorithm=method, sampleSize=None if exact else SAMPLE_SIZE, denominator=str(denominator),
                entries=[dict(key=rat(reels.key(raw)), mass=str(mass), sparse=not exact and 0 < mass < 30)
                         for raw, mass in sorted(histogram.items())],
                expectedRtp=rat(expected), hitRate=rat(Q(100 * (denominator - histogram[0]), denominator)),
                multiLineHitRate=rat(Q(100 * multiple, denominator)) if reels.paths else None,
                unreachableTiers=unreachable, everyGridPays=exact and histogram[0] == 0)


def forecast(model):
    return _forecast(legacy.compact(model))
