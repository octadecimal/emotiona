use crate::model::*;

pub fn reference(any: bool, reordered: bool) -> Model {
    let middle = if reordered {
        vec![0, 1, 0, 1]
    } else {
        vec![0, 0, 1, 1]
    };
    Model {
        rows: 2,
        strips: vec![vec![0, 0, 1, 1], middle, vec![0, 0, 1, 1]],
        tiers: vec![vec![(3, if any { 100 } else { 800 })], vec![]],
        rules: if any {
            Rules::Any
        } else {
            Rules::Lines(Direction::Left, vec![vec![0; 3], vec![1; 3]])
        },
    }
}

pub fn small(any: bool) -> Model {
    let motifs = [
        vec![0, 0, 1, 2],
        vec![0, 0, 1, 1, 2],
        vec![1, 1, 0, 2, 0, 2],
        vec![0, 0, 1, 1, 0, 2, 2],
        vec![1, 1, 2, 0, 0, 0, 1, 2],
    ];
    let tiers = if any {
        vec![vec![(6, 100), (9, 200)], vec![(6, 100)], vec![]]
    } else {
        vec![vec![(3, 100), (4, 200), (5, 400)], vec![(3, 100)], vec![]]
    };
    Model {
        rows: 3,
        strips: motifs.iter().map(|motif| motif.repeat(2)).collect(),
        tiers,
        rules: if any {
            Rules::Any
        } else {
            Rules::Lines(
                Direction::Both,
                vec![vec![0; 5], vec![1; 5], vec![2; 5], vec![0, 1, 2, 1, 0]],
            )
        },
    }
}

pub fn large(any: bool) -> Model {
    // Fixture setup only. Forecasts use independent SHA-256 counter lanes.
    let lengths = [47, 53, 59, 61, 67, 71];
    let mut state = 0x6973_44c1_3d22_7314u64;
    let strips = lengths
        .into_iter()
        .map(|length| {
            (0..length)
                .map(|_| {
                    state ^= state << 13;
                    state ^= state >> 7;
                    state ^= state << 17;
                    match state % 16 {
                        0..=3 => 0,
                        4..=7 => 1,
                        other => (other - 6) as u8,
                    }
                })
                .collect()
        })
        .collect();
    let mut tiers = vec![vec![]; 10];
    let rules = if any {
        tiers[0] = vec![(8, 100), (12, 200), (17, 500)];
        tiers[1] = vec![(8, 100), (12, 200), (17, 500)];
        tiers[2] = vec![(5, 100), (8, 300)];
        Rules::Any
    } else {
        tiers[0] = vec![(3, 100), (4, 200), (6, 1000)];
        tiers[1] = vec![(3, 100), (5, 200), (6, 700)];
        let mut paths: Vec<_> = (0..5).map(|row| vec![row; 6]).collect();
        paths.extend((0..5).map(|row| (0..6).map(|col| (row + col) % 5).collect()));
        Rules::Lines(Direction::Both, paths)
    };
    Model {
        rows: 5,
        strips,
        tiers,
        rules,
    }
}

pub fn rare(length: usize) -> Model {
    let mut strip = vec![1; length];
    strip[0] = 0;
    Model {
        strips: vec![strip; 3],
        rows: 2,
        tiers: vec![vec![(3, 100)], vec![]],
        rules: Rules::Lines(Direction::Left, vec![vec![0; 3]]),
    }
}

pub fn competing(left: usize, right: usize) -> Model {
    let line = [vec![0; left], vec![1; right]].concat();
    Model {
        strips: line.into_iter().map(|symbol| vec![symbol]).collect(),
        rows: 1,
        tiers: vec![vec![(3, 100)], vec![(3, 100)]],
        rules: Rules::Lines(Direction::Both, vec![vec![0; left + right]]),
    }
}
