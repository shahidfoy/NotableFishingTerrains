// Procedural hat models (toon-shaded, vertex-coloured like the avatar). Everything is authored in
// head space: origin at the centre of the head, +y up, +z the way the character faces.
// The head is a ~0.13 m sphere, so the top of the skull is at y ≈ 0.13.
//
// Animal hats are full "mascot" hoods that swallow the whole head; the rest sit on top. Either way
// the model is scaled up (see FIT) so it reads as big as the original bamboo hat.

import * as THREE from 'three';
import { Kit } from '../world/Kit';
import { TOON } from './Avatar';

const PI = Math.PI;
const INK = '#1c1a22';
const WHITE = '#f6f3ec';
const GOLD = '#e0b440';

/** A dome that hugs the head. theta ≈ 2.55 reaches below the chin (a full hood); 2.0 is a skull-cap. */
function cap(k: Kit, color: string, o: { r?: number; y?: number; z?: number; theta?: number; sy?: number } = {}) {
  const { r = 0.158, y = 0.05, z = -0.02, theta = 2.0, sy = 1 } = o;
  k.add(new THREE.SphereGeometry(r, 28, 18, 0, PI * 2, 0, theta), color, { y, z, sy });
}
/** Mirror a part left/right. */
const both = (fn: (s: number) => void) => [-1, 1].forEach(fn);
/** Eyes: white ball + pupil, facing forward. */
function eye(k: Kit, x: number, y: number, z: number, r = 0.03) {
  k.sphere(r, WHITE, { x, y, z });
  k.sphere(r * 0.5, INK, { x: x * 1.02, y, z: z + r * 0.8 });
}
/** z of the default hood sphere's surface at (x, y), for sticking face parts onto it. */
const hoodZ = (x: number, y: number) => -0.02 + Math.sqrt(Math.max(0.0004, 0.158 * 0.158 - x * x - (y - 0.05) * (y - 0.05)));
/** Flat-ish eyes on the front of a hood. */
function mascotEyes(k: Kit, o: { y?: number; gap?: number; r?: number; pupil?: string } = {}) {
  const { y = 0.03, gap = 0.058, r = 0.026 } = o;
  both((s) => {
    k.sphere(r, WHITE, { x: s * gap, y, z: hoodZ(s * gap, y) - 0.002, sz: 0.55 });
    k.sphere(r * 0.52, o.pupil ?? INK, { x: s * gap, y, z: hoodZ(s * gap, y) + r * 0.2, sz: 0.5 });
  });
}
/** Nose or similar small feature on the hood front. */
const nose = (k: Kit, color: string, x: number, y: number, r: number, sx = 1, sy = 0.8) =>
  k.sphere(r, color, { x, y, z: hoodZ(x, y) + r * 0.2, sx, sy, sz: 0.7 });
/** Thin dark line on the hood front (mouths, whiskers). */
const line = (k: Kit, color: string, w: number, x: number, y: number, rz = 0) =>
  k.box(w, 0.006, 0.006, color, { x, y, z: hoodZ(x, y) + 0.002, rz });

/** Scale about the head centre, plus a vertical shift that keeps a worn hat's base on the skull. */
const HOOD = { s: 2.2, dy: 0 };
const FIT: Record<string, { s: number; dy: number }> = {
  chef: { s: 1.9, dy: -0.075 },
  captain: { s: 1.9, dy: -0.07 },
  pirate: { s: 1.9, dy: -0.06 },
  wizard: { s: 1.8, dy: -0.065 },
  viking: { s: 2.0, dy: -0.04 },
  crown: { s: 2.0, dy: -0.09 },
  koi: { s: 2.0, dy: -0.12 },
  kitsune: { s: 1.9, dy: -0.06 },
  tonfish: { s: 2.0, dy: -0.05 },
  coral: { s: 2.0, dy: -0.09 },
  kabuto: { s: 2.0, dy: -0.04 },
};

type Builder = (k: Kit) => void;

const MODELS: Record<string, Builder> = {
  // ------------------------------------------------------------ worn on top
  chef: (k) => {
    k.cyl(0.126, 0.126, 0.08, WHITE, { y: 0.12 }, 22);
    k.sphere(0.1, WHITE, { y: 0.27 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * PI * 2;
      k.sphere(0.075, WHITE, { x: Math.sin(a) * 0.085, y: 0.22, z: Math.cos(a) * 0.085 });
    }
    k.cyl(0.127, 0.127, 0.014, '#cfcbc0', { y: 0.095 }, 22);
  },

  captain: (k) => {
    k.cyl(0.14, 0.15, 0.1, WHITE, { y: 0.12 }, 24);
    k.cyl(0.17, 0.17, 0.028, WHITE, { y: 0.178, rx: -0.08, z: 0.01 }, 26);
    k.cyl(0.152, 0.152, 0.03, '#26324d', { y: 0.082 }, 24);
    k.box(0.21, 0.014, 0.09, '#1a2338', { y: 0.075, z: 0.15, rx: 0.2 });
    k.sphere(0.02, GOLD, { y: 0.135, z: 0.148, sz: 0.5 });
    k.sphere(0.011, '#26324d', { y: 0.135, z: 0.158, sz: 0.4 });
  },

  pirate: (k) => {
    k.cyl(0.12, 0.15, 0.13, '#2a2a33', { y: 0.15 }, 24);
    k.sphere(0.12, '#2a2a33', { y: 0.215, sy: 0.5 });
    k.cyl(0.215, 0.215, 0.02, '#2a2a33', { y: 0.06 }, 28);
    k.add(new THREE.TorusGeometry(0.212, 0.01, 6, 36), GOLD, { y: 0.065, rx: PI / 2 });
    k.cone(0.07, 0.09, '#2a2a33', { x: 0, y: 0.095, z: 0.2, rx: PI / 2 + 0.2 }, 4); // front point
    k.sphere(0.034, WHITE, { y: 0.17, z: 0.14, sz: 0.5 });
    k.box(0.04, 0.02, 0.016, WHITE, { y: 0.145, z: 0.146 });
    both((s) => {
      k.sphere(0.008, INK, { x: s * 0.012, y: 0.175, z: 0.158 });
      k.box(0.11, 0.012, 0.01, WHITE, { y: 0.115, z: 0.155, rz: s * 0.45 });
    });
  },

  wizard: (k) => {
    k.cyl(0.25, 0.25, 0.014, '#5b3fa0', { y: 0.08 }, 32);
    k.cyl(0.15, 0.152, 0.04, GOLD, { y: 0.1 }, 24);
    k.cone(0.135, 0.34, '#5b3fa0', { y: 0.26, z: -0.015, rx: -0.12 }, 24);
    k.cone(0.07, 0.24, '#5b3fa0', { y: 0.47, z: -0.075, rx: -0.4 }, 20);
    for (const [x, y, z] of [[0.03, 0.2, 0.1], [-0.05, 0.27, 0.07], [0.04, 0.34, 0.035]]) k.sphere(0.013, '#ffe27a', { x, y, z });
  },

  viking: (k) => {
    cap(k, '#9aa3ab', { r: 0.148, y: 0.04, z: -0.03, theta: 1.95 });
    k.add(new THREE.TorusGeometry(0.138, 0.014, 8, 32), '#6d5a3c', { y: -0.008, rx: PI / 2, z: -0.03 });
    k.box(0.022, 0.1, 0.014, '#9aa3ab', { y: 0.12, z: 0.1 });
    both((s) => {
      k.cone(0.042, 0.19, '#f1e6c8', { x: s * 0.205, y: 0.1, z: -0.02, rz: -s * 0.9 }, 10);
      k.cone(0.026, 0.14, '#f1e6c8', { x: s * 0.29, y: 0.215, z: -0.02, rz: -s * 0.35 }, 8);
    });
  },

  crown: (k) => {
    k.cyl(0.132, 0.126, 0.07, GOLD, { y: 0.125 }, 24);
    k.cyl(0.108, 0.108, 0.03, '#a8322f', { y: 0.168 }, 20);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * PI * 2 + PI / 6;
      const x = Math.sin(a), z = Math.cos(a);
      k.cone(0.026, 0.09, GOLD, { x: x * 0.126, y: 0.19, z: z * 0.126 }, 6);
      k.sphere(0.012, '#ffe27a', { x: x * 0.126, y: 0.24, z: z * 0.126 });
      k.sphere(0.015, i % 2 ? '#d93a4a' : '#3a8fd9', { x: x * 0.132, y: 0.125, z: z * 0.132 });
    }
  },

  koi: (k) => {
    k.cyl(0.132, 0.126, 0.04, GOLD, { y: 0.13 }, 24);
    const fish = (x: number, z: number, ry: number, hue: string) => {
      k.with({ x, y: 0.2, z, ry }, () => {
        k.sphere(0.04, hue, { sz: 2.1, sy: 0.85 }, 12, 8);
        k.sphere(0.022, WHITE, { y: 0.02, z: -0.02, sz: 1.6 });
        k.cone(0.03, 0.06, hue, { z: -0.1, rx: -PI / 2, sx: 1.5, sy: 1 }, 4);
        k.cone(0.02, 0.05, '#f7d08a', { y: 0.035, z: -0.01, rx: -0.3, sx: 0.3 }, 3);
        k.sphere(0.008, INK, { x: 0.026, y: 0.01, z: 0.07 });
        k.sphere(0.008, INK, { x: -0.026, y: 0.01, z: 0.07 });
      });
    };
    fish(0.085, 0.0, -0.5, '#f08a2c');
    fish(-0.085, -0.02, PI + 0.5, '#e8452f');
  },

  kitsune: (k) => {
    const RED = '#c8323a';
    // a shallow lacquered cone: apex at y 0.205, brim at y 0.095 and r 0.24
    k.cyl(0.11, 0.12, 0.04, '#5a1f22', { y: 0.11 }, 20); // the head ring it sits on
    k.cone(0.24, 0.11, RED, { y: 0.15 }, 28);
    k.add(new THREE.TorusGeometry(0.24, 0.008, 6, 40), GOLD, { y: 0.096, rx: PI / 2 });
    k.add(new THREE.TorusGeometry(0.12, 0.006, 6, 28), GOLD, { y: 0.152, rx: PI / 2 });
    k.sphere(0.02, INK, { y: 0.205 });
    // a white fox-mask charm on a red cord, hanging off the right of the brim
    k.with({ x: 0.2, y: 0.03, z: 0.08, ry: 0.9 }, () => {
      k.cyl(0.003, 0.003, 0.05, RED, { y: 0.058 }, 5);
      k.sphere(0.034, WHITE, { sz: 0.55, sy: 1.05 });
      both((s) => {
        k.cone(0.013, 0.03, WHITE, { x: s * 0.02, y: 0.035, rz: -s * 0.35 }, 6);
        k.cone(0.007, 0.018, RED, { x: s * 0.02, y: 0.033, z: 0.006, rz: -s * 0.35 }, 5);
        k.box(0.016, 0.004, 0.004, RED, { x: s * 0.013, y: 0.004, z: 0.019, rz: s * 0.4 }); // slanted eyes
        k.cone(0.006, 0.03, RED, { x: s * 0.008, y: -0.05, rx: PI }, 5); // tassels
      });
      k.sphere(0.005, INK, { y: -0.012, z: 0.02 });
    });
  },

  tonfish: (k) => {
    const BLUE = '#0098ea';
    // a knitted beanie: ribbed band, ridged crown, then a little plush fish riding on top
    cap(k, BLUE, { r: 0.15, y: 0.045, z: -0.02, theta: 1.75 });
    k.cyl(0.152, 0.152, 0.05, '#0a74b8', { y: 0.06, z: -0.02 }, 26);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * PI * 2;
      k.box(0.008, 0.05, 0.012, '#0b6aa6', { x: Math.sin(a) * 0.154, y: 0.06, z: -0.02 + Math.cos(a) * 0.154, ry: a });
    }
    k.with({ y: 0.215, z: -0.02 }, () => {
      k.sphere(0.055, '#7fd0ff', { sz: 1.7, sy: 0.85 }, 14, 10);
      k.sphere(0.035, WHITE, { y: -0.02, z: 0.01, sz: 1.5, sy: 0.6 }); // pale belly
      k.cone(0.045, 0.07, BLUE, { z: -0.115, rx: -PI / 2, sx: 1.4, sy: 0.4 }, 4); // tail
      k.cone(0.03, 0.05, BLUE, { y: 0.05, z: -0.01, rx: -0.4, sx: 0.3 }, 3); // dorsal fin
      both((s) => {
        k.sphere(0.012, WHITE, { x: s * 0.03, y: 0.012, z: 0.07 });
        k.sphere(0.006, INK, { x: s * 0.032, y: 0.012, z: 0.079 });
      });
      // the TON diamond, embroidered on its side
      both((s) => k.box(0.004, 0.026, 0.026, WHITE, { x: s * 0.052, rx: PI / 4 }));
    });
  },

  coral: (k) => {
    k.cyl(0.13, 0.126, 0.05, '#d9c7a6', { y: 0.12 }, 24); // a sandy ring
    const branch = (a: number, h: number, color: string) => {
      const x = Math.sin(a) * 0.122, z = Math.cos(a) * 0.122;
      k.with({ x, y: 0.14, z, ry: a }, () => {
        k.cyl(0.012, 0.018, h, color, { y: h / 2, rz: 0.15 }, 6);
        k.cyl(0.008, 0.012, h * 0.55, color, { x: 0.025, y: h * 0.7, rz: -0.6 }, 5);
        k.cyl(0.008, 0.012, h * 0.5, color, { x: -0.02, y: h * 0.6, rz: 0.7 }, 5);
        k.sphere(0.013, color, { y: h + 0.005 });
      });
    };
    const hues = ['#f07a8a', '#ff9f5a', '#f05f7a', '#ffc070'];
    for (let i = 0; i < 8; i++) branch((i / 8) * PI * 2 + 0.2, 0.08 + (i % 3) * 0.025, hues[i % hues.length]);
    k.sphere(0.024, '#fbf6ee', { y: 0.13, z: 0.135, sz: 0.8 }); // the pearl
    k.add(new THREE.TorusGeometry(0.026, 0.005, 6, 16), GOLD, { y: 0.13, z: 0.13 });
  },

  kabuto: (k) => {
    const LACQUER = '#3b3f4a';
    cap(k, LACQUER, { r: 0.152, y: 0.04, z: -0.025, theta: 1.9 });
    // riveted bands round the bowl
    for (const [y, r] of [[0.09, 0.144], [0.15, 0.106]]) k.add(new THREE.TorusGeometry(r, 0.006, 6, 32), '#565b68', { y, z: -0.025, rx: PI / 2 });
    k.sphere(0.018, GOLD, { y: 0.19, z: -0.025 }); // the crown boss
    // the neck guard: three flared lames at the back and sides
    for (let i = 0; i < 3; i++) {
      k.cyl(0.17 + i * 0.022, 0.19 + i * 0.022, 0.03, i % 2 ? '#a8322f' : LACQUER,
        { y: 0.02 - i * 0.032, z: -0.04 }, 26);
    }
    k.box(0.2, 0.012, 0.07, LACQUER, { y: 0.055, z: 0.14, rx: 0.35 }); // visor
    // golden crescent crest (kuwagata)
    k.with({ y: 0.17, z: 0.14 }, () => {
      k.sphere(0.022, GOLD, { sz: 0.5 });
      both((s) => {
        k.box(0.014, 0.12, 0.008, GOLD, { x: s * 0.045, y: 0.05, rz: -s * 0.45 });
        k.box(0.012, 0.08, 0.008, GOLD, { x: s * 0.085, y: 0.13, rz: -s * 0.1 });
      });
    });
  },

  // ------------------------------------------------------------ mascot hoods (replace the head)
  angler: (k) => {
    const SKIN = '#2c3550';
    cap(k, SKIN, { theta: 2.55 });
    // a wide, toothy jaw under the eyes
    k.box(0.2, 0.012, 0.02, '#151a2a', { y: -0.04, z: hoodZ(0, -0.04) - 0.005 });
    for (let i = 0; i < 7; i++) {
      const x = -0.075 + i * 0.025;
      k.cone(0.007, 0.03, WHITE, { x, y: -0.028, z: hoodZ(x, -0.04) + 0.004, rx: PI }, 4);
    }
    mascotEyes(k, { y: 0.06, gap: 0.07, r: 0.03 });
    both((s) => k.cone(0.03, 0.07, '#3d4870', { x: s * 0.16, y: 0.02, z: -0.02, rz: -s * PI / 2 }, 5)); // side fins
    // the lure: a stalk leaning forward off the brow, ending in a light that glows over the face
    k.cyl(0.005, 0.008, 0.1, '#3d4870', { y: 0.2, z: 0.1, rx: 0.9 }, 5);
    k.sphere(0.024, '#bfffe0', { y: 0.235, z: 0.15 }, 12, 9, true);
  },

  frog: (k) => {
    cap(k, '#6fbf5a', { theta: 2.55 });
    k.sphere(0.125, '#bfe38a', { y: -0.025, z: hoodZ(0, -0.025) - 0.1, sy: 0.55, sz: 0.4 });
    both((s) => {
      k.sphere(0.058, '#6fbf5a', { x: s * 0.075, y: 0.2, z: 0.0 });
      eye(k, s * 0.075, 0.215, 0.02, 0.046);
      nose(k, '#3e7f36', s * 0.016, 0.0, 0.007);
    });
    line(k, '#2f5e2a', 0.15, 0, -0.055);
  },

  cat: (k) => {
    cap(k, '#f0a04b', { theta: 2.55 });
    both((s) => {
      k.cone(0.06, 0.12, '#f0a04b', { x: s * 0.095, y: 0.205, z: -0.01, rz: -s * 0.25 }, 4);
      k.cone(0.033, 0.075, '#f2a7b5', { x: s * 0.093, y: 0.2, z: 0.014, rz: -s * 0.25 }, 4);
      for (const dy of [-0.012, 0.012]) line(k, '#fff6e6', 0.075, s * 0.1, -0.045 + dy, s * dy * 4);
    });
    for (const x of [-0.035, 0, 0.035]) k.box(0.016, 0.01, 0.07, '#b9651f', { x, y: 0.205, z: -0.02 });
    mascotEyes(k, { y: 0.025 });
    nose(k, '#f2849a', 0, -0.02, 0.014);
    line(k, '#7a3b18', 0.05, 0, -0.05);
  },

  panda: (k) => {
    cap(k, '#f7f5f0', { theta: 2.55 });
    both((s) => {
      k.sphere(0.058, INK, { x: s * 0.105, y: 0.17, z: -0.04, sz: 0.7 });
      k.sphere(0.03, '#4a4650', { x: s * 0.105, y: 0.17, z: -0.012, sz: 0.5 });
      k.sphere(0.034, INK, { x: s * 0.058, y: 0.025, z: hoodZ(s * 0.058, 0.025) - 0.004, sx: 0.8, sy: 1.15, sz: 0.4, rz: s * 0.5 }); // eye patches
      k.sphere(0.011, WHITE, { x: s * 0.058, y: 0.03, z: hoodZ(s * 0.058, 0.03) + 0.004 });
    });
    nose(k, INK, 0, -0.025, 0.016, 1.3, 0.8);
    k.box(0.006, 0.02, 0.006, INK, { y: -0.047, z: hoodZ(0, -0.047) + 0.002 });
  },

  bunny: (k) => {
    cap(k, '#f6e9ee', { theta: 2.55 });
    both((s) => {
      const lean = s > 0 ? -0.3 : 0.16;
      k.capsule(0.04, 0.26, '#f6e9ee', { x: s * 0.06, y: 0.36, z: -0.04, rz: lean, rx: -0.12 });
      k.capsule(0.022, 0.2, '#f2a7b5', { x: s * 0.06, y: 0.365, z: -0.02, rz: lean, rx: -0.12 });
    });
    mascotEyes(k, { y: 0.03 });
    nose(k, '#f2849a', 0, -0.015, 0.013);
    for (const x of [-0.008, 0.008]) k.box(0.014, 0.022, 0.006, WHITE, { x, y: -0.05, z: hoodZ(x, -0.05) + 0.002 });
  },

  fox: (k) => {
    cap(k, '#e2742f', { theta: 2.55 });
    both((s) => {
      k.cone(0.062, 0.15, '#e2742f', { x: s * 0.095, y: 0.22, z: -0.02, rz: -s * 0.2 }, 4);
      k.cone(0.032, 0.08, '#2a2018', { x: s * 0.093, y: 0.21, z: 0.014, rz: -s * 0.2 }, 4);
      k.cone(0.032, 0.05, WHITE, { x: s * 0.114, y: 0.275, z: -0.02, rz: -s * 0.2 }, 4);
    });
    k.sphere(0.075, WHITE, { y: -0.04, z: hoodZ(0, -0.04) - 0.04, sx: 1.25, sy: 0.7, sz: 0.55 }); // muzzle
    mascotEyes(k, { y: 0.03, r: 0.022 });
    nose(k, INK, 0, -0.015, 0.014);
  },

  crab: (k) => {
    cap(k, '#cf5a3f', { theta: 2.55 });
    both((s) => {
      k.cyl(0.009, 0.009, 0.09, '#cf5a3f', { x: s * 0.05, y: 0.22, z: 0.03 }, 6);
      eye(k, s * 0.05, 0.28, 0.03, 0.032);
      k.sphere(0.055, '#e0664a', { x: s * 0.17, y: 0.06, z: 0.03, sx: 1.2, sy: 0.85 });
      k.cone(0.028, 0.075, '#b2432c', { x: s * 0.175, y: 0.125, z: 0.03, rz: -s * 0.4 }, 6);
      k.cone(0.022, 0.06, '#b2432c', { x: s * 0.21, y: 0.11, z: 0.03, rz: -s * 1.0 }, 6);
    });
    mascotEyes(k, { y: 0.025 });
    line(k, '#7a2a1a', 0.07, 0, -0.045);
    for (const x of [-0.04, 0, 0.04]) k.sphere(0.014, '#f0a58f', { x, y: 0.18, z: -0.07 });
  },

  jelly: (k) => {
    cap(k, '#cdb0e2', { r: 0.175, y: 0.03, z: -0.012, theta: 2.45 });
    k.sphere(0.055, '#e7d6f3', { y: 0.18, z: -0.03, sx: 1.4, sy: 0.5 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * PI * 2;
      const x = Math.sin(a) * 0.16, z = Math.cos(a) * 0.16 - 0.012;
      k.capsule(0.013, 0.14 + (i % 3) * 0.04, '#b99ad6', { x, y: -0.13, z, rz: -Math.sin(a) * 0.12 });
    }
    for (const [x, z] of [[0.07, 0.04], [-0.08, -0.02], [0.02, -0.09]]) k.sphere(0.015, '#f0c6dc', { x, y: 0.16, z });
    both((s) => {
      k.sphere(0.026, WHITE, { x: s * 0.06, y: 0.0, z: 0.158, sz: 0.55 });
      k.sphere(0.014, '#5b3f7a', { x: s * 0.06, y: 0.0, z: 0.168, sz: 0.5 });
    });
  },

  puffer: (k) => {
    k.sphere(0.17, '#e3cf6b', { y: 0.0, z: -0.01 }, 18, 12);
    k.sphere(0.12, '#f7efbf', { y: -0.05, z: 0.03, sy: 0.7, sz: 0.9 });
    const N = 34;
    for (let i = 0; i < N; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / N);
      const th = i * 2.399963;
      const dx = Math.sin(phi) * Math.cos(th), dy = Math.cos(phi), dz = Math.sin(phi) * Math.sin(th);
      if (dy < -0.5 || (dz > 0.3 && dy < 0.6)) continue; // keep the face and chin clear
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz));
      const e = new THREE.Euler().setFromQuaternion(q);
      k.cone(0.016, 0.06, '#c9a93c', { x: dx * 0.172, y: dy * 0.172, z: -0.01 + dz * 0.172, rx: e.x, ry: e.y, rz: e.z }, 5);
    }
    both((s) => {
      eye(k, s * 0.075, 0.04, 0.14, 0.036);
      k.cone(0.035, 0.07, '#e8963c', { x: s * 0.175, y: -0.02, z: -0.01, rz: -s * 1.4 }, 5);
    });
    k.sphere(0.022, '#d9805a', { y: -0.05, z: 0.165, sx: 1.3, sy: 0.8, sz: 0.6 });
  },

  octopus: (k) => {
    cap(k, '#b0617a', { r: 0.15, y: 0.04, theta: 2.55 });
    k.sphere(0.14, '#b0617a', { y: 0.2, z: -0.05, sy: 1.2 }, 16, 12);
    for (const [x, y, z] of [[0.06, 0.28, 0.03], [-0.07, 0.24, 0.04], [0.0, 0.33, -0.05], [0.09, 0.19, -0.08]]) k.sphere(0.018, '#8f4660', { x, y, z });
    mascotEyes(k, { y: 0.03, gap: 0.06, r: 0.03 });
    line(k, '#6a2c40', 0.04, 0, -0.04);
    for (let i = 0; i < 8; i++) {
      const a = PI * 0.4 + (i / 7) * PI * 1.2; // around the back and sides
      const x = Math.sin(a) * 0.12, z = Math.cos(a) * 0.12 - 0.03;
      k.capsule(0.024, 0.2, '#b0617a', { x, y: -0.12, z, rz: -Math.sin(a) * 0.3, rx: Math.cos(a) * 0.3 });
      k.sphere(0.012, '#e9b2c1', { x: x * 1.12, y: -0.15, z: z * 1.12 });
    }
  },

  shark: (k) => {
    cap(k, '#7d8c93', { theta: 2.55 });
    k.sphere(0.11, '#e8eef0', { y: -0.045, z: hoodZ(0, -0.045) - 0.05, sx: 1.2, sy: 0.6, sz: 0.5 });
    k.cone(0.08, 0.22, '#6b7a82', { y: 0.28, z: -0.05, rx: -0.35, sx: 0.3 }, 3);
    for (let i = -4; i <= 4; i++) {
      const x = i * 0.019;
      k.cone(0.01, 0.03, WHITE, { x, y: -0.052, z: hoodZ(x, -0.052) + 0.004, rx: PI }, 4);
    }
    line(k, INK, 0.17, 0, -0.045);
    both((s) => {
      k.sphere(0.017, INK, { x: s * 0.07, y: 0.035, z: hoodZ(s * 0.07, 0.035) });
      k.cone(0.05, 0.12, '#6b7a82', { x: s * 0.165, y: 0.0, z: -0.04, rz: -s * 1.3, sy: 0.7, sz: 0.3 }, 3);
    });
  },

  swordfish: (k) => {
    cap(k, '#4a6f8f', { theta: 2.55 });
    k.sphere(0.11, '#c9d6e0', { y: -0.05, z: hoodZ(0, -0.05) - 0.05, sx: 1.2, sy: 0.6, sz: 0.5 });
    k.cone(0.03, 0.55, '#8a97a3', { y: 0.01, z: hoodZ(0, 0.01) + 0.22, rx: PI / 2 - 0.05 }, 8);
    k.cone(0.065, 0.16, '#3b5a77', { y: 0.27, z: -0.06, rx: -0.4, sx: 0.3 }, 3);
    both((s) => eye(k, s * 0.1, 0.035, hoodZ(s * 0.1, 0.035) - 0.02, 0.03));
  },

  dragon: (k) => {
    cap(k, '#c0442f', { theta: 2.55 });
    for (let i = 0; i < 5; i++) {
      const z = 0.07 - i * 0.052;
      k.cone(0.026 - i * 0.002, 0.075 - i * 0.008, '#f1e6c8', { y: 0.05 + Math.sqrt(Math.max(0.0004, 0.158 * 0.158 - (z + 0.02) ** 2)) + 0.012, z, rx: -0.2 }, 4);
    }
    both((s) => {
      k.cone(0.036, 0.24, '#f1e6c8', { x: s * 0.1, y: 0.2, z: -0.07, rx: -0.9, rz: -s * 0.25 }, 8);
      k.sphere(0.028, GOLD, { x: s * 0.06, y: 0.035, z: hoodZ(s * 0.06, 0.035), sy: 0.6, sx: 1.2, sz: 0.6 });
      k.sphere(0.009, INK, { x: s * 0.06, y: 0.035, z: hoodZ(s * 0.06, 0.035) + 0.012, sx: 0.5, sy: 1.5 });
      k.cone(0.075, 0.13, '#2fa39a', { x: s * 0.155, y: 0.03, z: -0.03, rz: -s * 1.45, sy: 0.9, sz: 0.25 }, 4);
    });
    k.sphere(0.07, '#a4362a', { y: -0.03, z: hoodZ(0, -0.03), sx: 1.2, sy: 0.7, sz: 0.9 }); // snout
    both((s) => k.sphere(0.008, INK, { x: s * 0.018, y: -0.02, z: hoodZ(s * 0.018, -0.02) + 0.06 }));
  },
};

/** Builds the hat for `id` (scaled big, in head space), or null if it has no procedural model (bamboo is built by the player). */
export function buildHatModel(id: string): THREE.Group | null {
  const fill = MODELS[id];
  if (!fill) return null;
  const k = new Kit();
  k.ao = 0;
  fill(k);
  const model = k.build({ material: TOON });
  const fit = FIT[id] ?? HOOD;
  model.scale.setScalar(fit.s);
  model.position.y = fit.dy;
  return model;
}
