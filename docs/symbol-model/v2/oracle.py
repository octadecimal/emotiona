"""Independent arithmetic for the bounded contract fixtures."""

from collections import Counter, defaultdict
from fractions import Fraction as Q
from functools import lru_cache
from hashlib import sha256
from itertools import product
from math import ceil, comb, gcd, prod
from struct import pack


MASK64 = (1 << 64) - 1
MASK32 = (1 << 32) - 1
VERSIONS = {"api": 2, "engine": 2, "estimator": 1, "fitter": 1}
CLASSIC = "22222 11111 33333 12321 32123 11233 33211 21112 23332 12221 32223 22122 22322 12121 32323 21212 23232 13131 31313 12333 32111 11123 33321 13231 31213"


class ContractError(ValueError):
    def __init__(self, code, path, **fields):
        super().__init__(code)
        self.code, self.path, self.fields = code, path, fields


def require(condition, code, path, **fields):
    if not condition:
        raise ContractError(code, path, **fields)


def rat(value):
    value = Q(value)
    return f"{value.numerator}/{value.denominator}"


def symbols(model):
    return sorted(model["symbols"], key=lambda symbol: symbol["id"])


def tier(symbol, count):
    return next((t for t in reversed(symbol["tiers"]) if count >= t["count"]), None)


def geometry(model):
    columns, rows = model["columns"], model["rows"]
    return columns, rows, columns * rows


def complexity(model, budget=0, prefix="/model"):
    x, rows, cells = geometry(model)
    syms = symbols(model)
    size = len(syms)
    rules = model["rules"]
    lines = rules["mode"] == "lines"
    paths = rules.get("paths", [])
    limit = x if lines else cells
    tiers = [t for s in syms for t in s["tiers"]]
    invalid = "invalid_model"
    require(3 <= cells <= 40 and (not lines or x >= 3), invalid, prefix)
    require(len({s["id"] for s in syms}) == size, invalid, prefix + "/symbols")
    names = [s["name"] for s in syms]
    require(all(n and n == n.strip() for n in names) and len(set(names)) == size,
            invalid, prefix + "/symbols")
    require(bool(tiers), invalid, prefix + "/symbols")
    for s in syms:
        counts = [t["count"] for t in s["tiers"]]
        awards = [t["award"] for t in s["tiers"]]
        require(counts == sorted(set(counts)) and all(c <= limit for c in counts)
                and awards == sorted(awards), invalid, prefix + "/symbols")
    require(all(len(p) == x and all(r < rows for r in p) for p in paths)
            and len(set(map(tuple, paths))) == len(paths), invalid, prefix + "/rules/paths")
    unit = gcd(*(t["award"] for t in tiers))
    if lines:
        keys = 1 + len(paths) * max(t["award"] for t in tiers) // unit
        states = size**cells
        evaluation = 2 * len(paths) * x
        exact_work = states * (cells + evaluation)
        marginal_work = size + size**2 * x * (x - 1) // 2
    else:
        keys = 1 + cells * max(ceil(Q(t["award"], unit * t["count"])) for t in tiers)
        states = comb(cells + size - 1, size - 1)
        evaluation = cells + size
        exact_work = states * size
        marginal_work = size * (cells + 1)
    weights = [s["weight"] for s in syms]
    delta = max(min(10_000 - w, (w + 9) // 10) for w in weights)
    bits = cells * (sum(weights) + delta).bit_length() + ((keys - 1) * unit).bit_length()
    grids = budget + 400_000 + (1 + 2 * size) * 25_000
    work = grids * (cells * (8 + size.bit_length()) + evaluation) + 8 * keys**2
    require(keys <= 1024 and marginal_work <= 4096 and bits <= 768
            and work <= 2_000_000_000, "model_limit", prefix)
    return states <= 250_000 and exact_work <= 20_000_000


def digest(domain, seed, block, attempt):
    return sha256(b"emotiona-grid-v" + pack(">BBQI", 1, domain, seed, block)
                  + attempt.to_bytes(3, "big")).digest()


def tickets(words, weight):
    for attempt, word in enumerate(words):
        if attempt == 8:
            break
        scaled = word * weight
        if scaled & MASK64 >= (1 << 64) % weight:
            return scaled >> 64, attempt
    raise ContractError("retry_exhausted", None)


def grid(seed, domain, cells, weights):
    total = sum(weights)
    lookup = tuple(i for i, w in enumerate(weights) for _ in range(w)) if total <= 128 else None
    threshold = (1 << 64) % total
    result = []
    for block in range((cells + 3) // 4):
        raw = digest(domain, seed, block, 0)
        for lane in range(min(4, cells - len(result))):
            start = 8 * lane
            scaled = int.from_bytes(raw[start:start + 8], "big") * total
            if scaled & MASK64 < threshold:
                words = (int.from_bytes(digest(domain, seed, block, a)[start:start + 8], "big")
                         for a in range(1, 8))
                ticket, _ = tickets(words, total)
            else:
                ticket = scaled >> 64
            if lookup is not None:
                result.append(lookup[ticket])
                continue
            for i, weight in enumerate(weights):
                if ticket < weight:
                    result.append(i)
                    break
                ticket -= weight
    return tuple(result)


def best_edge(path, awards, direction):
    candidates = []
    for rank, edge in enumerate(("left", "right")):
        if direction not in (edge, "both"):
            continue
        ordered = path if edge == "left" else path[::-1]
        count = next((i for i, s in enumerate(ordered) if s != ordered[0]), len(path))
        award, threshold = awards[ordered[0]][count]
        if award:
            candidates.append((count, award, -rank, ordered[0], threshold))
    return max(candidates, default=None)


class Evaluator:
    def __init__(self, model):
        self.syms = symbols(model)
        self.weights = tuple(s["weight"] for s in self.syms)
        self.x, _, self.cells = geometry(model)
        self.rules = model["rules"]
        self.paths = [tuple(row * self.x + col for col, row in enumerate(p))
                      for p in self.rules.get("paths", [])]
        self.stakes = len(self.paths) or 1
        limit = self.x if self.paths else self.cells
        self.awards = []
        for s in self.syms:
            choices = [tier(s, n) for n in range(limit + 1)]
            self.awards.append(tuple((t["award"], t["count"]) if t else (0, 0)
                                     for t in choices))
        self.edge = lru_cache(maxsize=100_000)(
            lambda path: best_edge(path, self.awards, self.rules["direction"]))

    def grid(self, seed, domain=0):
        return grid(seed, domain, self.cells, self.weights)

    def key(self, raw_award):
        return Q(raw_award, 100 * self.stakes)

    def raw(self, cells):
        if not self.paths:
            return sum(self.awards[s][n][0] for s, n in Counter(cells).items())
        return sum(win[1] for path in self.paths
                   if (win := self.edge(tuple(cells[i] for i in path))))

    def explanation(self, cells):
        entries = []
        if self.paths:
            for i, p in enumerate(self.paths):
                win = self.edge(tuple(cells[j] for j in p))
                if win:
                    count, award, reverse, symbol, threshold = win
                    matched = p[::-1] if reverse else p
                    entries.append((symbol, count, award, threshold, matched[:count],
                                    {"path": i, "edge": "right" if reverse else "left"}))
        else:
            for s, n in sorted(Counter(cells).items()):
                award, threshold = self.awards[s][n]
                if award:
                    entries.append((s, n, award, threshold,
                                    [j for j, symbol in enumerate(cells) if symbol == s], {}))
        return [dict(symbolId=self.syms[s]["id"], count=n, award=a, tierCount=t,
                     cells=[list(divmod(j, self.x)) for j in indices], **other)
                for s, n, a, t, indices, other in entries]

    def exact_histogram(self):
        hist = Counter()
        if self.paths:
            for cells in product(range(len(self.syms)), repeat=self.cells):
                hist[self.raw(cells)] += prod(self.weights[i] for i in cells)
        else:
            def visit(symbol, left, mass, award):
                if symbol == len(self.syms) - 1:
                    hist[award + self.awards[symbol][left][0]] += mass * self.weights[symbol]**left
                    return
                for n in range(left + 1):
                    visit(symbol + 1, left - n,
                          mass * comb(left, n) * self.weights[symbol]**n,
                          award + self.awards[symbol][n][0])
            visit(0, self.cells, 1, 0)
        return hist

    def sample(self, domain, size):
        return Counter(self.raw(self.grid(seed, domain)) for seed in range(size))

    def marginal(self):
        total = sum(self.weights)
        if not self.paths:
            numerator = sum(self.awards[s][n][0] * comb(self.cells, n)
                            * w**n * (total - w)**(self.cells - n)
                            for s, w in enumerate(self.weights)
                            for n in range(self.cells + 1))
            return Q(numerator, total**self.cells)
        x = self.x
        numerator = sum(self.awards[s][x][0] * w**x for s, w in enumerate(self.weights))
        for i, wi in enumerate(self.weights):
            for j, wj in enumerate(self.weights):
                for a in range(1, x):
                    for b in range(1, x - a + 1):
                        gap = x - a - b
                        if gap == 0:
                            middle = int(i != j)
                        elif gap == 1:
                            middle = total - wi - (wj if i != j else 0)
                        else:
                            middle = (total - wi) * (total - wj) * total**(gap - 2)
                        edges = [(a, self.awards[i][a][0], 0), (b, self.awards[j][b][0], -1)]
                        direction = self.rules["direction"]
                        allowed = edges if direction == "both" else [edges[direction == "right"]]
                        award = max((e for e in allowed if e[1]), default=(0, 0, 0))[1]
                        numerator += award * wi**a * wj**b * middle
        return Q(numerator, total**x)

    def every_grid_pays(self):
        return not self.paths and sum(s["tiers"][0]["count"] - 1 if s["tiers"] else self.cells
                                      for s in self.syms) < self.cells


def forecast(model, domain=1, size=100_000):
    exact = complexity(model)
    evaluator = Evaluator(model)
    raw = evaluator.exact_histogram() if exact else evaluator.sample(domain, size)
    denominator = sum(evaluator.weights)**evaluator.cells if exact else size
    assert sum(raw.values()) == denominator
    expected = evaluator.marginal()
    if exact:
        assert expected * evaluator.stakes == Q(sum(k * n for k, n in raw.items()), denominator)
    raw.setdefault(0, 0)
    return dict(versions=VERSIONS, method="exact" if exact else "estimated",
                sampleSize=None if exact else size, denominator=str(denominator),
                entries=[dict(key=rat(evaluator.key(k)), mass=str(n), sparse=not exact and 0 < n < 30)
                         for k, n in sorted(raw.items())],
                expectedRtp=rat(expected), hitRate=rat(100 * Q(denominator - raw[0], denominator)),
                everyGridPays=evaluator.every_grid_pays() or (exact and not raw[0]))


def masses(forecast_result):
    return {Q(e["key"]): int(e["mass"]) for e in forecast_result["entries"]}


def mix32(x):
    x = ((x ^ (x >> 16)) * 0x7FEB352D) & MASK32
    x = ((x ^ (x >> 15)) * 0x846CA68B) & MASK32
    return x ^ (x >> 16)


def shuffle(items, seed):
    result = list(items)
    for j in range(len(result) - 1, 0, -1):
        i = mix32(j ^ seed ^ 0xAAA45) * (j + 1) >> 32
        result[i], result[j] = result[j], result[i]
    return result
