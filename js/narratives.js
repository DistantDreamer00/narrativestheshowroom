AFRAME.registerComponent('tatami-floor', {
init: function () {
const canvas = document.createElement('canvas');
canvas.width = 2048;
canvas.height = 2048;
const ctx = canvas.getContext('2d');
// Base tatami color
ctx.fillStyle = '#B9A77D';
ctx.fillRect(0, 0, 2048, 2048);
const cols = 8;
const rows = 16;
const matW = 256;
const matH = 128;
for (let row = 0; row < rows; row++) {
for (let col = 0; col < cols; col++) {
const offset = (row % 2) * 128;
const x = col * matW - offset;
const y = row * matH;
// Mat surface
ctx.fillStyle = '#C9B98F';
ctx.fillRect(x, y, matW, matH);
// Woven fibers
for (let i = 0; i < matH; i += 3) {
ctx.fillStyle = i % 6 === 0
? 'rgba(90,75,45,0.25)'
: 'rgba(255,245,210,0.3)';
ctx.fillRect(x, y + i, matW, 1);
}
// Vertical woven fibers
for (let i = 0; i < matW; i += 7) {
ctx.fillStyle = 'rgba(90,75,45,0.15)';
ctx.fillRect(x + i, y, 1, matH);
}
// Mat border
ctx.strokeStyle = '#777052';
ctx.lineWidth = 8;
ctx.strokeRect(x + 4, y + 4, matW - 8, matH - 8);
}
}
// Generate Three.js texture
const texture = new THREE.CanvasTexture(canvas);
texture.colorSpace = THREE.SRGBColorSpace;
texture.wrapS = THREE.RepeatWrapping;
texture.wrapT = THREE.RepeatWrapping;
// Apply texture after mesh is available
const applyTexture = () => {
const mesh = this.el.getObject3D('mesh');
if (!mesh) return;
mesh.material.map = texture;
mesh.material.color.set('#ffffff');
mesh.material.roughness = 1;
mesh.material.metalness = 0;
mesh.material.needsUpdate = true;
};
this.el.addEventListener('object3dset', applyTexture);
applyTexture();
}
});
// Shows a message on the info panel (skips quietly if there is no #status text)
function say(message) {
const status = document.querySelector('#status');
if (status) status.setAttribute('value', message);
}
// How high is the surface under a point? Standing table or floor
function groundHeight(x, z) {
// Standing table by the cross: the Bible starts at 0.82 m (0.77 + halfHeight 0.05).
// Make the 0.4s bigger if the Bible falls off when you set it down near the edge.
const overStandingTable = Math.abs(x - 0.05) < 0.4 && Math.abs(z + 12.8) < 0.4;
return overStandingTable ? 0.77 : 0;
}
// STEP 2A: background music starts on the first click (Enter VR counts)
AFRAME.registerComponent('background-music', {
init: function () {
const start = () => {
THREE.AudioContext.getContext().resume();
this.el.components.sound.playSound();
document.removeEventListener('click', start);
};
document.addEventListener('click', start);
}
});
// STEP 4: pinch near the object to pick it up, open your fingers to drop it
AFRAME.registerComponent('pick-up', {
schema: { halfHeight: { default: 0.05 } },
init: function () {
this.hand = null; // which hand holds it
this.speed = 0; // how fast it falls
this.pos = this.el.object3D.position;
// Pinch near it = pick it up
this.el.sceneEl.addEventListener('pinchstart', (e) => {
const tip = QuestHands[e.detail.hand].tip;
if (this.hand) return;
if (tip.distanceTo(this.pos) > 0.12) return; // too far
this.hand = e.detail.hand;
this.el.components.sound__pickup.playSound();
say('HOLDING IT');
});
// Open your fingers = let go
this.el.sceneEl.addEventListener('pinchend', (e) => {
if (this.hand !== e.detail.hand) return;
this.hand = null;
this.speed = 0;
say('LET GO');
});
},
tick: function (time, delta) {
// Held: follow your fingertip
if (this.hand) {
this.pos.copy(QuestHands[this.hand].tip);
return;
}
// Not held: fall until it lands
const ground = groundHeight(this.pos.x, this.pos.z);
const landY = ground + this.data.halfHeight;
if (this.pos.y > landY) {
this.speed += 9.8 * delta / 1000;
this.pos.y -= this.speed * delta / 1000;
if (this.pos.y <= landY) { // just landed
this.pos.y = landY;
this.speed = 0;
this.el.components.sound__land.playSound();
}
}
}
});
/* =====================================================================
quest-hands.js — reads your hands (and controllers) on Meta Quest 3
You do not need to change this file.
What it gives you:
Two events on the scene:
'pinchstart' and 'pinchend' e.detail.hand = 'left' or 'right'
Live hand data, updated every frame:
QuestHands.right.tip where your right index fingertip is (x, y, z in meters)
QuestHands.right.tracked true when the headset can see that hand
QuestHands.right.pinching true while you are pinching
QuestHands.right.rotation which way your hand is turned (a THREE.Quaternion)
QuestHands.right.roomTip the fingertip in your real room (ignores the rig)
(same for QuestHands.left)
If your scene has an entity with id="rig" around the camera and hands,
tip and rotation include where the rig has moved you.
Controllers work too: the trigger = pinch, the controller tip = fingertip.
On a computer: hold SPACE = right-hand pinch, so you can test without a headset.
===================================================================== */
const QuestHands = {
left: { tip: new THREE.Vector3(), roomTip: new THREE.Vector3(), rotation: new THREE.Quaternion(), tracked: false, pinching: false },
right: { tip: new THREE.Vector3(), roomTip: new THREE.Vector3(), rotation: new THREE.Quaternion(), tracked: false, pinching: false }
};
const PINCH_ON = 0.02; // thumb and index closer than 2 cm = pinch starts
const PINCH_OFF = 0.035; // further apart than 3.5 cm = pinch ends
AFRAME.registerComponent('quest-hands', {
init: function () {
const scene = this.el;
this.matrix = new THREE.Matrix4();
this.rigTurn = new THREE.Quaternion();
// Browsers keep sound off until the user clicks or presses a key.
// Clicking "Enter VR" counts, so sound works in the headset.
const wake = () => THREE.AudioContext.getContext().resume();
document.addEventListener('click', wake);
document.addEventListener('keydown', wake);
// Controllers: the trigger counts as a pinch
scene.addEventListener('enter-vr', () => {
const session = scene.xrSession;
if (!session) return;
session.addEventListener('selectstart', (e) => {
if (!e.inputSource.hand) this.setPinch(e.inputSource.handedness, true);
});
session.addEventListener('selectend', (e) => {
if (!e.inputSource.hand) this.setPinch(e.inputSource.handedness, false);
});
// If a hand disappears while pinching, end the pinch
session.addEventListener('inputsourceschange', (e) => {
e.removed.forEach((s) => this.setPinch(s.handedness, false));
});
});
// Computer: hold SPACE to pinch with the right hand
window.addEventListener('keydown', (e) => {
if (e.code === 'Space' && !e.repeat) this.setPinch('right', true);
});
window.addEventListener('keyup', (e) => {
if (e.code === 'Space') this.setPinch('right', false);
});
},
setPinch: function (hand, on) {
const h = QuestHands[hand];
if (!h || h.pinching === on) return;
h.pinching = on;
this.el.emit(on ? 'pinchstart' : 'pinchend', { hand: hand });
},
// Your real room -> the scene. Without a rig they are the same.
toScene: function (h) {
h.roomTip.copy(h.tip);
if (!this.rig) return;
h.tip.applyMatrix4(this.rig.matrixWorld);
h.rotation.premultiply(this.rig.getWorldQuaternion(this.rigTurn));
},
tick: function () {
const scene = this.el;
const session = scene.xrSession, frame = scene.frame;
QuestHands.left.tracked = false;
QuestHands.right.tracked = false;
// Works in VR and in mixed reality (AR / passthrough)
if (!(scene.is('vr-mode') || scene.is('ar-mode')) || !session || !frame) return;
const ref = scene.renderer.xr.getReferenceSpace();
if (!ref) return;
const rigEl = document.querySelector('#rig');
this.rig = rigEl ? rigEl.object3D : null;
if (this.rig) this.rig.updateMatrixWorld();
for (const source of session.inputSources) {
const h = QuestHands[source.handedness];
if (!h) continue;
if (source.hand) {
// Tracked hand: read the index fingertip and the thumb tip
const index = frame.getJointPose(source.hand.get('index-finger-tip'), ref);
const thumb = frame.getJointPose(source.hand.get('thumb-tip'), ref);
if (!index || !thumb) continue;
const a = index.transform.position, b = thumb.transform.position;
h.tip.set(a.x, a.y, a.z);
const wrist = frame.getJointPose(source.hand.get('wrist'), ref);
if (wrist) {
const o = wrist.transform.orientation;
h.rotation.set(o.x, o.y, o.z, o.w);
}
this.toScene(h);
h.tracked = true;
const gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
if (gap < PINCH_ON) this.setPinch(source.handedness, true);
else if (gap > PINCH_OFF) this.setPinch(source.handedness, false);
} else {
// Controller: use a point 5 cm in front of it
const pose = frame.getPose(source.targetRaySpace, ref);
if (!pose) continue;
h.tip.set(0, 0, -0.05).applyMatrix4(this.matrix.fromArray(pose.transform.matrix));
const o = pose.transform.orientation;
h.rotation.set(o.x, o.y, o.z, o.w);
this.toScene(h);
h.tracked = true;
}
}
}
});
