/* lab/led.js: bench 07, LED.
 *
 * How a light-emitting diode turns electricity into one colour. The crystal
 * has a band gap; an electron that crosses the junction falls through it and
 * gives up the difference as one photon, so the gap sets the colour:
 * E = h c / lambda, from the kernel. The bench reads a typical peak
 * wavelength for each LED out of spectrum-data.js and derives frequency and
 * photon energy from it; nothing here is typed in twice.
 *
 * The circuit is the other half. A lit LED drops a roughly fixed forward
 * voltage Vf, which follows the photon energy without being equal to it, and
 * the supply's remaining volts have to go somewhere: a series resistor,
 * R = (Vs - Vf) / I. The bench works that out live, snaps it to the nearest
 * E12 value, paints the colour bands, and then says what current that real
 * part passes. Below Vf the LED stays dark. With the resistor removed the
 * bench does not invent a current: an ideal source across a diode has no
 * honest answer, so it says the LED burns out and why there is no number.
 *
 * Schematic: the glow, the electron, the hole and the photon's wiggle are
 * drawn. The gap's height on screen is proportional to the photon energy,
 * and the photon's drawn wavelength to the real one. The spectrum panel is a
 * sketch (Gaussian peaks of typical width), not a measured curve, and the
 * bench says so. Brightness follows current through a soft curve, because an
 * eye's response is closer to logarithmic than linear.
 */
import { ship } from '../ship/ship.js';
import { fitFov, THREE, P, clamp, sm, octave, dial, chips, readouts, voice, chase, glowSprite } from './bench.js';

const LEDS = window.SPECTRUM_DATA.LEDS;
const EV_UNIT = 0.58;                 // scene units per electronvolt of gap
const QUARTER_WATT = 0.25;            // the ordinary through-hole resistor
const BAND_NAMES = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'];
const BAND_HEX = [0x1a1a1a, 0x7a4a21, 0xd1322c, 0xf08a1c, 0xf2d21b, 0x2f9e44, 0x2b6fd6, 0x8a4fd0, 0x8c8f94, 0xf4f4f4];
const GOLD = 0xc9a227, SILVER = 0xc0c4c8;
const multName = e => e >= 0 ? BAND_NAMES[e] : e === -1 ? 'gold' : 'silver';
const multHex = e => e >= 0 ? BAND_HEX[e] : e === -1 ? GOLD : SILVER;

export const question = {
  id: 'led', title: 'Bench 07 · LED',
  text: 'A red LED and a blue LED. Which one needs more volts before it lights?',
  choices: ['Red', 'Blue', 'Neither: an LED is an LED'], answer: 1,
  reveal: 'Blue. A blue photon carries about 2.6 eV and a red one about 2.0 eV, and every electron that crosses the junction has to be handed roughly that much energy first. So a blue LED typically wants about 3 V where a red one lights near 2 V, and a single 1.5 V cell lights neither.',
};
const whiteQuestion = {
  id: 'led-white', title: 'Bench 07 · LED, white',
  text: 'An LED makes one colour, set by its band gap. So how does an ordinary white LED make white?',
  choices: ['A semiconductor with a white band gap', 'A blue LED under a yellow phosphor', 'A tiny white-hot filament inside the dome'], answer: 1,
  reveal: 'A blue LED under a coat of yellow phosphor. Some of the blue gets through; the phosphor absorbs the rest and glows in one broad hump from green to red, and the eye adds the two to white. No gap can emit white: one gap, one colour.',
};
export const questions = [question, whiteQuestion];

/* the spectrum sketch: a Gaussian of the LED's width, plus the phosphor hump */
const gauss = (nm, c, fwhm) => Math.exp(-4 * Math.LN2 * (nm - c) * (nm - c) / (fwhm * fwhm));
const emission = (led, nm) => Math.min(1, gauss(nm, led.nm, led.fwhm) + (led.phosphor ? led.phosphor.level * gauss(nm, led.phosphor.nm, led.phosphor.fwhm) : 0));

export function mount({ el, hud, ctrl, out, solved }) {
  /* ---- truth ---- */
  const T = { id: 'red', vs: 5, ma: 20, resistor: true };
  let led = LEDS.find(l => l.id === T.id), S = null;
  const strip = octave(hud), say = voice(out);
  const seen = new Set([T.id]);
  const hz = l => P.freqOfLambda(l.nm * 1e-9), eV = l => P.energyEV(hz(l));
  const volts = v => v.toFixed(1) + ' V';
  const vt = v => Math.round(v * 100) % 10 ? v.toFixed(2) : v.toFixed(1);     // 1.35 stays 1.35, 2 reads 2.0
  // a white LED is drawn white; anything else takes the kernel's colour for
  // its wavelength, which outside 380 to 750 nm is the band's translation colour
  const rgbOf = l => l.phosphor ? [255, 255, 255] : P.lambdaRGB(l.nm);

  /* ---- the sums ----
     dark: below the range, nothing. dim: inside the range with a resistor in
     the way, perhaps a glimmer. knee: inside the range with no resistor, the
     current is whatever this one diode allows. burn: above the range with no
     resistor. lit: a resistor value exists. */
  function solve() {
    const [lo, hi] = led.vf, vf = led.vfTyp, vs = T.vs;
    const s = { lo, hi, vf, vs, mode: 'lit', r: 0, e12: 0, amps: 0, watts: 0, bright: 0 };
    if (vs < lo) s.mode = 'dark';
    else if (!T.resistor) s.mode = vs > hi ? 'burn' : 'knee';
    else if (vs <= vf) s.mode = 'dim';
    else {
      s.r = P.seriesResistor(vs, vf, T.ma / 1000);
      s.e12 = P.nearestE12(s.r);
      s.amps = (vs - vf) / s.e12;
      s.watts = s.amps * s.amps * s.e12;
    }
    s.bright = s.mode === 'lit' ? clamp(Math.pow(s.amps / 0.02, 0.6), 0.1, 1.35) : s.mode === 'dim' ? 0.08 : s.mode === 'knee' ? 0.5 : 0;
    return s;
  }

  /* ---- the panel: what comes out, sketched ---- */
  const spec = document.createElement('div'); spec.className = 'finder ledspec';
  spec.innerHTML = '<span class="k">spectrum · sketch</span><canvas aria-hidden="true"></canvas><div class="ax"><span>1000 nm</span><span>300 nm</span></div>';
  hud.appendChild(spec);
  const specCv = spec.querySelector('canvas'), specCtx = specCv.getContext('2d');
  const NM_L = 1000, NM_R = 300;          // long waves on the left, as on the ship's beam
  function drawSpec() {
    const r = specCv.getBoundingClientRect(); if (!r.width) return;
    const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    specCv.width = W; specCv.height = H;
    const base = Math.round(5 * dpr), top = H - base - 1;
    for (let x = 0; x < W; x++) {
      const nm = NM_L + (NM_R - NM_L) * x / (W - 1), c = P.lambdaRGB(nm), vis = nm >= 380 && nm <= 750;
      specCtx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${vis ? 0.9 : 0.35})`;
      specCtx.fillRect(x, H - base, 1, base);
      const h = emission(led, nm) * (top - 2);
      if (h > 0.5) { specCtx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${vis ? 0.95 : 0.8})`; specCtx.fillRect(x, top - h, 1, h); }
    }
  }
  new ResizeObserver(drawSpec).observe(specCv);

  /* labels that carry a live number sit in the DOM over the scene */
  const mk = () => { const d = document.createElement('div'); d.className = 'ledtag num'; d.hidden = true; hud.appendChild(d); return d; };
  const lSupply = mk(), lRes = mk(), lLed = mk(), lGap = mk();
  // and the names of things, quieter, so they stay legible at any size
  const name = t => { const d = mk(); d.className = 'ledtag ledname'; d.textContent = t; return d; };
  const nC = name('conduction band'), nV = name('valence band');
  const note = el.querySelector('.vp-note:not(.right)');

  /* ---- readouts ---- */
  const R = readouts(out, [
    { id: 'light', k: 'the light it makes' },
    { id: 'chip', k: 'semiconductor, typically' },
    { id: 'vf', k: 'forward voltage, typical' },
    { id: 'r', k: 'series resistor' },
    { id: 'e12', k: 'nearest E12 value' },
  ]);
  const swatches = hexes => hexes.map(h => `<span class="swatch" style="background:#${h.toString(16).padStart(6, '0')}"></span>`).join('');

  function story() {
    const e = eV(led).toFixed(2), over = led.vfTyp - eV(led);
    switch (led.id) {
      case 'ir': return `A gap of ${e} eV makes a ${led.nm} nm photon, past the red edge of sight at 750 nm, so a remote's LED looks dead to you while it shouts at the television. A phone camera can see it flash.`;
      case 'red': return `A gap of ${e} eV: each electron that falls across it gives up one red photon and nothing else. The colour belongs to the crystal, not to the tint of the plastic dome.`;
      case 'amber': return `Add aluminium to the red LED's crystal and the gap widens to ${e} eV; the same fall now gives amber. Red and amber LEDs run within a tenth of a volt of their photon energy.`;
      case 'green': return `Pure green is the blue LED's nitride crystal with more indium, which narrows the gap to ${e} eV. It still asks for a blue LED's voltage: about ${over.toFixed(1)} V more than its photon carries, lost as heat on the way.`;
      case 'blue': return `A wide gap, ${e} eV, in a nitride crystal that nobody could grow well until the 1990s. The blue LED took the 2014 Nobel Prize in Physics, because blue was the piece missing from white.`;
      case 'white': return `No band gap makes white. This is a blue LED, ${led.nm} nm, under a yellow phosphor: some blue gets through, the phosphor soaks up the rest and glows from about ${led.phosphor.lo} to ${led.phosphor.hi} nm, and the eye adds the two to white.`;
      default: return `${e} eV a photon, beyond the violet edge of sight at 380 nm. You cannot see it, but fluorescent dyes can: they swallow the ultraviolet and glow in the visible, which is how a banknote checker works.`;
    }
  }

  function report() {
    S = solve();
    const f = hz(led), e = eV(led), band = P.bandOf(f), c = rgbOf(led), over = led.vfTyp - e;
    const where = band.id === 'visible' ? 'inside the visible octave' : band.id === 'infrared' ? 'in the infrared, below the red edge of the visible octave' : 'in the ultraviolet, above the violet edge of the visible octave';
    R.el('light').style.setProperty('--p', c.join(' '));
    R.set('light', `${led.nm}<span class="u">nm</span> &nbsp;${e.toFixed(2)}<span class="u">eV</span>`,
      `${P.fmtFreq(f)}, ${where}. E = hc/λ.` + (led.phosphor ? ` That is the chip's blue; the phosphor turns part of it into a hump from about ${led.phosphor.lo} to ${led.phosphor.hi} nm.` : ''));
    R.set('chip', led.chip, led.long + '.');
    R.set('vf', `${led.vf[0].toFixed(1)} to ${led.vf[1].toFixed(1)}<span class="u">V</span>`,
      `The sums use ${vt(led.vfTyp)} V. The photon's energy over the electron's charge is ${e.toFixed(2)} V: ` +
      (Math.abs(over) < 0.05 ? 'this LED runs almost exactly at it.' : `this LED runs about ${over.toFixed(1)} V above it.`) + ' V<sub>f</sub> follows E/e; it is not equal to it.');
    const sum = `(${volts(S.vs)} − ${vt(S.vf)} V) / ${T.ma} mA`;
    if (S.mode === 'lit') {
      const [d1, d2, ex] = P.resistorDigits(S.e12);
      R.set('r', P.fmtOhms(S.r), `${sum}: the volts the LED does not use, over the current you want.`);
      R.set('e12', P.fmtOhms(S.e12), `${swatches([BAND_HEX[d1], BAND_HEX[d2], multHex(ex), GOLD])}${BAND_NAMES[d1]}, ${BAND_NAMES[d2]}, ${multName(ex)}, then gold for ±5%. It passes ${(S.amps * 1000).toFixed(1)} mA and turns ${Math.round(S.watts * 1000)} mW into heat.`);
    } else if (S.mode === 'burn' || S.mode === 'knee') {
      R.set('r', '<span class="u">removed</span>', 'Nothing in the circuit sets the current now.');
      R.set('e12', '<span class="u">none</span>', S.mode === 'burn' ? 'Far too much current: the LED burns out.' : 'The current is whatever this one LED allows.');
    } else {
      R.set('r', '<span class="u">no value</span>', `${volts(S.vs)} is ${S.mode === 'dark' ? 'below' : 'not above'} the forward voltage, so there are no spare volts for a resistor to drop.`);
      R.set('e12', '<span class="u">none</span>', S.mode === 'dark' ? 'The LED will not light.' : 'The LED may glow faintly, or not at all.');
    }
    // the vessel's one line: a broken circuit first, otherwise why this colour
    const range = `${led.vf[0].toFixed(1)} to ${led.vf[1].toFixed(1)} V`;
    if (S.mode === 'dark') say(`${volts(S.vs)} is below the ${led.vf[0].toFixed(1)} V this LED needs before it conducts enough to glow. It will not light, and no resistor can fix that: it needs more volts.`);
    else if (S.mode === 'dim') say(`${volts(S.vs)} only just reaches this LED's forward voltage, ${range}. It may glow faintly or not at all, and there are no volts left over for a resistor to work with.`);
    else if (S.mode === 'knee') say(`No resistor, and ${volts(S.vs)} sits inside the range where this LED switches on, ${range}. The current is whatever this one LED happens to allow, from a glimmer to too much: near the knee a tenth of a volt changes it severalfold.`);
    else if (S.mode === 'burn') say(`No resistor: ${volts(S.vs)} across an LED that settles near ${vt(S.vf)} V. Past its forward voltage an LED's current climbs steeply with every tenth of a volt, and nothing here holds it back. Far too much flows and the LED burns out. The ship will not invent a number for that current: it depends on the wires and the supply, not on the LED.`);
    else if (S.watts > QUARTER_WATT) say(`That resistor turns ${Math.round(S.watts * 1000)} mW into heat, more than an ordinary quarter-watt part should carry. Use one rated for more, or ask for less current.`);
    else if (S.vs - S.vf < 0.5) say(`Only ${(S.vs - S.vf).toFixed(2)} V to spare for the resistor. The typical forward voltage is a guess to a few tenths of a volt from one LED to the next, so with this little headroom the real current could land far from the target.`);
    else say(story());

    lSupply.textContent = volts(S.vs);
    lRes.textContent = T.resistor ? (S.mode === 'lit' ? P.fmtOhms(S.e12, true).trim() : 'resistor') : 'no resistor';
    lLed.textContent = S.mode === 'lit' ? (S.amps * 1000).toFixed(1) + ' mA' : S.mode === 'burn' ? 'burnt out' : S.mode === 'knee' ? 'unregulated' : S.mode === 'dim' ? 'barely on' : 'dark';
    lGap.textContent = e.toFixed(2) + ' eV';
    const unseen = band.id !== 'visible';
    note.textContent = led.phosphor ? 'The spectrum is a sketch, a blue peak and a phosphor hump, not a measured curve. Gap height follows the blue photon\'s energy.'
      : unseen ? `The eye cannot see ${led.nm} nm: the glow is drawn in the ship's colour for ${band.id === 'uv' ? 'ultraviolet' : 'infrared'}. The gap is to scale; the spectrum is a sketch.`
      : 'Gap height follows the photon energy. The glow, the electron and the spectrum are sketches, not measurements.';
    strip.light(S.bright > 0 ? nm => 0.1 + 0.88 * emission(led, nm) * Math.min(1, S.bright + 0.25) : null);
    restyle();
  }

  /* ---- the scene: a circuit on the left, the inside of the chip on the right ---- */
  const BX = -2.2, TOP = 0, BOT = -0.95, RX = -1.6, AN = -1.05, CA = -0.85, LX = -0.95, LB = 0.42;
  const DX0 = 0.5, DX1 = 2.45, DROP = 1.75, SLAB = 0.26;
  const col = new THREE.Color(), circuit = new THREE.Group(), chip = new THREE.Group();
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x7f93aa });
  const box = (g, mat, w, h, x, y, d = 0.03) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, 0); g.add(m); return m; };
  const wire = (x1, y1, x2, y2) => box(circuit, wireMat, Math.abs(x2 - x1) + 0.03, Math.abs(y2 - y1) + 0.03, (x1 + x2) / 2, (y1 + y2) / 2);
  wire(BX, -0.3, BX, TOP); wire(BX, TOP, AN, TOP); wire(AN, TOP, AN, LB); wire(CA, LB, CA, BOT); wire(CA, BOT, BX, BOT); wire(BX, BOT, BX, -0.7);
  // the supply: a cell with its positive cap up
  box(circuit, new THREE.MeshStandardMaterial({ color: 0x33485e, metalness: 0.5, roughness: 0.5 }), 0.26, 0.4, BX, -0.5, 0.2);
  box(circuit, new THREE.MeshStandardMaterial({ color: GOLD, metalness: 0.7, roughness: 0.4 }), 0.26, 0.06, BX, -0.3, 0.2);
  // the resistor: a body and four bands, repainted from the E12 value
  const resistor = new THREE.Group(); resistor.position.set(RX, TOP, 0); resistor.rotation.z = Math.PI / 2;
  resistor.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.3, 6, 16), new THREE.MeshStandardMaterial({ color: 0xd9c8a0, roughness: 0.75 })));
  const bands = [0.15, 0.07, -0.01, -0.15].map(y => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.045, 16), new THREE.MeshStandardMaterial({ roughness: 0.6 })); m.position.y = y; resistor.add(m); return m; });
  circuit.add(resistor);
  // the LED: lead frame, flange, body and dome, with a glow that follows the current
  const frameMat = new THREE.MeshBasicMaterial({ color: 0x5b6878 });
  box(circuit, frameMat, 0.03, 0.22, AN, LB + 0.11); box(circuit, frameMat, 0.1, 0.26, CA + 0.02, LB + 0.13);
  const domeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTint: { value: new THREE.Color() }, uGlow: { value: 0 } },
    vertexShader: 'varying vec3 vN, vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
    fragmentShader: `uniform vec3 uTint; uniform float uGlow; varying vec3 vN, vV;
      void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        vec3 c = mix(vec3(0.62, 0.72, 0.82), uTint, 0.55) * (0.16 + 0.6 * f) + uTint * uGlow * (0.55 + 0.45 * (1.0 - f));
        gl_FragColor = vec4(c, 0.16 + 0.5 * f + 0.3 * min(uGlow, 1.0)); }`,
  });
  const dome = new THREE.Group(); dome.position.set(LX, LB, 0);
  const part = (geo, y) => { const m = new THREE.Mesh(geo, domeMat); m.position.y = y; m.renderOrder = 3; dome.add(m); };
  part(new THREE.CylinderGeometry(0.235, 0.235, 0.05, 28), 0.025);
  part(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 28, 1, true), 0.2);
  part(new THREE.SphereGeometry(0.2, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), 0.35);
  circuit.add(dome);
  const core = glowSprite(0xffffff, 0.5, 0), halo = glowSprite(0xffffff, 2.4, 0);
  core.position.set(LX, LB + 0.3, 0.05); halo.position.set(LX, LB + 0.3, 0.04);
  circuit.add(halo, core);

  // inside the chip: two bands of allowed energy, and the gap between them
  const slabMat = new THREE.MeshBasicMaterial({ color: 0x3d6fa8, transparent: true, opacity: 0.26, depthWrite: false });
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0x9fd0ff });
  const W = DX1 - DX0, MX = (DX0 + DX1) / 2;
  const slabC = box(chip, slabMat, W, SLAB, MX, 0, 0.001), slabV = box(chip, slabMat, W, SLAB, MX, 0, 0.001);
  const edgeC = box(chip, edgeMat, W, 0.022, MX, 0), edgeV = box(chip, edgeMat, W, 0.022, MX, 0);
  const arrow = box(chip, new THREE.MeshBasicMaterial({ color: 0x8a94a6 }), 0.014, 1, DX0 + 0.2, 0);
  const electron = new THREE.Group();
  electron.add(new THREE.Mesh(new THREE.CircleGeometry(0.04, 20), new THREE.MeshBasicMaterial({ color: 0xeaf6ff, transparent: true })), glowSprite(0x9fd0ff, 0.34, 0.9));
  const hole = new THREE.Mesh(new THREE.RingGeometry(0.036, 0.056, 24), new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true }));
  electron.position.z = hole.position.z = 0.02;
  // the photon: a short wave packet whose drawn wavelength follows the real one
  const PN = 140, PL = 0.8;
  const photon = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, depthWrite: false }));
  photon.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PN * 3), 3));
  const flash = glowSprite(0xffffff, 0.5, 0);
  photon.position.z = flash.position.z = 0.03;
  // a one-pixel line is too faint to carry the colour, so it is drawn three times a hair apart
  const photon2 = photon.clone(), photon3 = photon.clone(); photon2.position.y = 0.007; photon3.position.y = -0.007; photon.add(photon2, photon3);
  chip.add(electron, hole, photon, flash);

  const disp = { g: eV(led) * EV_UNIT, b: 0 };
  let phase = 0, burnT = -1, lastMode = '';
  /* recolour and reshape everything that depends on which LED is in the socket */
  function restyle() {
    const c = rgbOf(led); col.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
    domeMat.uniforms.uTint.value.copy(S.mode === 'burn' ? col.clone().multiplyScalar(0.12) : col);
    core.material.color.copy(col).lerp(new THREE.Color(1, 1, 1), 0.55); halo.material.color.copy(col);
    // the chip always emits its own gap's colour; a white LED's chip is blue
    const pc = P.lambdaRGB(led.nm); photon.material.color.setRGB(pc[0] / 255, pc[1] / 255, pc[2] / 255, THREE.SRGBColorSpace); flash.material.color.copy(photon.material.color);
    const lam = 0.2 * led.nm / 630, pos = photon.geometry.attributes.position;
    for (let i = 0; i < PN; i++) { const s = i / (PN - 1), x = (s - 0.5) * PL; pos.setXYZ(i, x, 0.12 * Math.exp(-Math.pow((s - 0.5) / 0.24, 2)) * Math.sin(2 * Math.PI * x / lam), 0); }
    pos.needsUpdate = true;
    resistor.visible = T.resistor;
    if (S.mode === 'lit') { const [d1, d2, ex] = P.resistorDigits(S.e12); [BAND_HEX[d1], BAND_HEX[d2], multHex(ex), GOLD].forEach((h, i) => bands[i].material.color.setHex(h)); bands.forEach(b => { b.visible = true; }); }
    else bands.forEach(b => { b.visible = false; });       // no value, no code to paint
    if (S.mode === 'burn' && lastMode !== 'burn') burnT = 0;
    lastMode = S.mode;
    drawSpec();
  }

  /* ---- controls ---- */
  chips(ctrl, LEDS.map(l => ({ id: l.id, name: l.name, b: l.nm + ' nm', on: l.id === T.id })), {
    onPick(it) {
      T.id = it.id; led = LEDS.find(l => l.id === it.id); seen.add(it.id); report();
      if (seen.has('red') && seen.has('blue')) solved('led');
      if (it.id === 'white') solved('led-white');
    },
  });
  const dials = document.createElement('div'); dials.className = 'dials'; ctrl.appendChild(dials);
  const PRESETS = [{ id: '1.5', name: 'one AA cell' }, { id: '3', name: 'two AA cells' }, { id: '4.5', name: 'three AA cells' }, { id: '5', name: 'USB', on: true }, { id: '9', name: '9 V battery' }];
  const dV = dial(dials, { label: 'supply voltage', min: 1.5, max: 12, step: 0.1, value: T.vs, fmt: v => v.toFixed(1) + ' V', onInput: v => { T.vs = v; dV.input.setAttribute('aria-valuetext', v.toFixed(1) + ' volts'); presets.mark(String(v)); report(); } });
  const dI = dial(dials, { label: 'current you want through the LED', min: 1, max: 30, step: 1, value: T.ma, fmt: v => v + ' mA', onInput: v => { T.ma = v; dI.input.setAttribute('aria-valuetext', v + ' milliamps'); report(); } });
  dV.input.setAttribute('aria-valuetext', T.vs.toFixed(1) + ' volts'); dI.input.setAttribute('aria-valuetext', T.ma + ' milliamps');
  const presets = chips(ctrl, PRESETS.map(p => Object.assign(p, { b: (+p.id).toFixed(1) + ' V' })), { onPick: it => dV.set(+it.id, true) });
  chips(ctrl, [{ id: 'nor', name: 'take the resistor out' }], { radio: false, cls: 'gain', onPick: (it, b) => {
    T.resistor = !T.resistor; b.setAttribute('aria-pressed', String(!T.resistor)); b.textContent = T.resistor ? 'take the resistor out' : 'put the resistor back'; report();
  } });

  /* ---- the viewport ---- */
  el.style.cursor = 'default';           // nothing on this bench is dragged
  const v3 = new THREE.Vector3();
  function place(node, x, y, tx, ty, vp) {
    v3.set(x, y, 0).project(vp.camera);
    node.hidden = false;
    node.style.left = ((v3.x * 0.5 + 0.5) * vp.size.w).toFixed(1) + 'px'; node.style.top = ((-v3.y * 0.5 + 0.5) * vp.size.h).toFixed(1) + 'px';
    node.style.transform = `translate(${tx}, ${ty})`;
  }
  ship.viewport(el, {
    fov: 36,
    resize(vp) { fitFov(vp, 36); },
    setup(vp) {
      vp.camera.position.set(0.1, 0, 5.2); vp.camera.lookAt(0.1, 0, 0);
      const key = new THREE.DirectionalLight(0xfff2dc, 1.8); key.position.set(-2, 3, 4);
      vp.scene.add(circuit, chip, new THREE.AmbientLight(0x8fa3c0, 1.1), key);
      restyle();
    },
    frame(vp) {
      const dt = vp.dt, move = ship.motion, lit = S.bright > 0 && S.mode !== 'burn';
      disp.g = move ? chase(disp.g, eV(led) * EV_UNIT, dt, 7) : eV(led) * EV_UNIT;
      // a burn is a flash and then nothing; held still, it is simply nothing
      let target = S.bright;
      if (S.mode === 'burn') { if (move && burnT >= 0 && burnT < 0.45) { burnT += dt; target = 2.2; } else target = 0; }
      if (S.mode === 'knee' && move) target *= 0.75 + 0.25 * Math.sin(vp.t * 9) * Math.sin(vp.t * 2.3);
      disp.b = move ? chase(disp.b, target, dt, S.mode === 'burn' ? 18 : 9) : target;
      const b = disp.b;
      domeMat.uniforms.uGlow.value = b;
      core.material.opacity = clamp(b * 1.1, 0, 1); core.scale.setScalar(0.3 + 0.35 * b);
      halo.material.opacity = clamp(b * 0.55, 0, 0.8); halo.scale.setScalar(1.2 + 1.5 * Math.sqrt(b));

      const g = disp.g, yc = g / 2, yv = -g / 2;
      edgeC.position.y = yc; edgeV.position.y = yv; slabC.position.y = yc + SLAB / 2; slabV.position.y = yv - SLAB / 2;
      arrow.scale.y = Math.max(0.01, g - 0.08);
      // one electron, one hole, one photon: they meet at the junction and the
      // gap's energy leaves as light. More current, more of them per second.
      if (move && lit) phase = (phase + dt * (0.22 + 0.4 * Math.min(1, b))) % 1;
      const pe = lit ? (move ? phase : 0.56) : 0, pp = lit ? (move ? phase : 0.76) : 0;
      const slide = sm(Math.min(1, pe / 0.5)), fall = sm(clamp((pe - 0.5) / 0.12, 0, 1)), gone = pe >= 0.62;
      electron.visible = hole.visible = !gone;
      electron.position.x = DX0 + 0.15 + (DROP - DX0 - 0.15) * slide; electron.position.y = (yc + 0.1) + (yv - 0.1 - yc - 0.1) * fall;
      hole.position.x = DX1 - 0.1 + (DROP - DX1 + 0.1) * slide; hole.position.y = yv - 0.1;
      const fly = clamp((pp - 0.56) / 0.44, 0, 1), on = lit && pp > 0.56;
      photon.visible = flash.visible = on;
      photon.position.x = flash.position.x = DROP + 0.1 + fly * 1.15; photon.position.y = flash.position.y = 0;
      photon.material.opacity = on ? 1 - sm((fly - 0.65) / 0.35) : 0; flash.material.opacity = on ? 0.45 * (1 - sm((fly - 0.5) / 0.5)) : 0;

      place(lSupply, BX + 0.22, -0.5, '0', '-50%', vp);
      place(lRes, RX, TOP + 0.2, '-50%', '-100%', vp);
      place(lLed, (BX + CA) / 2, BOT - 0.08, '-50%', '0', vp);     // under the return wire, where the current runs
      place(lGap, DX0 + 0.28, 0, '0', '-50%', vp);
      place(nC, MX, yc + SLAB + 0.06, '-50%', '-100%', vp); place(nV, MX, yv - SLAB - 0.06, '-50%', '0', vp);
    },
  });
  report();
  return { report };
}
