// Opening courses for the repertoire trainer. Each line is a main-line
// sequence in SAN from the starting position; `color` is the side you play.
// test/unit/openings.test.js replays every line to check it's legal.

export const COURSES = [
  // ---------------- White ----------------
  {
    id: 'italian',
    name: 'Italian Game',
    color: 'w',
    description: '1.e4 e5 2.Nf3 Nc6 3.Bc4: quick development and pressure on f7.',
    lines: [
      { id: 'giuoco-pianissimo', name: 'Giuoco Pianissimo', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 a4' },
      { id: 'two-knights-d3', name: 'Two Knights: quiet 4.d3', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6 c3' },
      { id: 'two-knights-ng5', name: 'Two Knights: 4.Ng5 attack', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Be2 h6 Nf3 e4 Ne5' },
      { id: 'italian-vs-d6', name: 'Against the Hungarian (3...Be7)', moves: 'e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6 d5 Nb8 c3 Nf6 O-O O-O Re1' },
    ],
  },
  {
    id: 'london',
    name: 'London System',
    color: 'w',
    description: '1.d4 and 2.Bf4: the same solid setup against almost anything.',
    lines: [
      { id: 'london-main', name: 'Main line vs ...d5 and ...e6', moves: 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3' },
      { id: 'london-c5', name: 'Early ...c5', moves: 'd4 d5 Bf4 c5 e3 Nc6 c3 Nf6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3' },
      { id: 'london-kid', name: "Against a King's Indian setup", moves: 'd4 Nf6 Bf4 g6 e3 Bg7 Nf3 O-O Be2 d6 h3 c5 c3' },
      { id: 'london-qb6', name: 'Against an early ...Qb6', moves: 'd4 d5 Bf4 c5 e3 Nc6 c3 Qb6 Qb3 c4 Qc2 Bf5 Qc1 e6 Nd2' },
    ],
  },
  {
    id: 'queens-gambit',
    name: "Queen's Gambit",
    color: 'w',
    description: '1.d4 d5 2.c4: offer a pawn to take the centre.',
    lines: [
      { id: 'qgd-tartakower', name: 'Declined: Tartakower', moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5' },
      { id: 'qga', name: 'Accepted', moves: 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 a4' },
      { id: 'qg-slav', name: 'Against the Slav', moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O' },
      { id: 'qg-exchange', name: 'Exchange variation', moves: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 Nbd7 Qc2' },
    ],
  },

  // ---------------- Black vs 1.e4 ----------------
  {
    id: 'caro-kann',
    name: 'Caro-Kann Defence',
    color: 'b',
    description: '1.e4 c6: a rock-solid answer to 1.e4.',
    lines: [
      { id: 'ck-classical', name: 'Classical 4...Bf5', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6' },
      { id: 'ck-advance', name: 'Advance: Short system', moves: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 Nd7 O-O Ne7' },
      { id: 'ck-exchange', name: 'Exchange', moves: 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4 Qb3 Qd7 Nd2 e6' },
      { id: 'ck-two-knights', name: 'Two Knights', moves: 'e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3 Qxf3 e6 d4 Nf6 Bd3 dxe4 Nxe4 Qxd4' },
    ],
  },
  {
    id: 'najdorf',
    name: 'Sicilian Najdorf',
    color: 'b',
    description: '1.e4 c5 and 5...a6: sharp, flexible and full of fight.',
    lines: [
      { id: 'najdorf-english', name: 'English Attack 6.Be3', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7' },
      { id: 'najdorf-bg5', name: 'Main line 6.Bg5', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7' },
      { id: 'najdorf-be2', name: 'Classical 6.Be2', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O' },
      { id: 'sicilian-alapin', name: 'Against the Alapin 2.c3', moves: 'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6' },
    ],
  },

  // ---------------- Black vs 1.d4 ----------------
  {
    id: 'kings-indian',
    name: "King's Indian Defence",
    color: 'b',
    description: '1.d4 Nf6 2.c4 g6: let White take the centre, then strike back.',
    lines: [
      { id: 'kid-classical', name: 'Classical main line', moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7' },
      { id: 'kid-samisch', name: 'Sämisch 5.f3', moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5 d5 Nh5' },
      { id: 'kid-fianchetto', name: 'Fianchetto', moves: 'd4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7 Nc3 e5 e4 c6' },
    ],
  },
  {
    id: 'slav',
    name: 'Slav Defence',
    color: 'b',
    description: '1.d4 d5 2.c4 c6: hold the centre without blocking your bishop.',
    lines: [
      { id: 'slav-main', name: 'Main line 4.Nc3 dxc4', moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O O-O Qe2 Nbd7' },
      { id: 'slav-exchange', name: 'Exchange', moves: 'd4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Bf4 Nc6 e3 Bf5' },
      { id: 'slav-e3', name: 'Quiet 4.e3', moves: 'd4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6 Nh4 Bg6' },
      { id: 'slav-vs-london', name: 'Against the London', moves: 'd4 d5 Bf4 c5 e3 Nc6 c3 Qb6 Qb3 c4 Qc2 Bf5 Qc1 e6' },
    ],
  },
];

// Your own lines live in a course of their own, built on the page.
export const MY_COURSE_ID = 'mine';
