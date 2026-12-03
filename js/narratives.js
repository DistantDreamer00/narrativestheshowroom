// ============================================================
// TATAMI FLOOR
// ============================================================
AFRAME.registerComponent('tatami-floor', {
    init: function () {
        const canvas = document.createElement('canvas');
        canvas.width = 2048;
        canvas.height = 2048;

        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#B9A77D';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const cols = 8;
        const rows = 16;
        const matW = 256;
        const matH = 128;

        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                const offset = (row % 2) * 128;
                const x = col * matW - offset;
                const y = row * matH;

                ctx.fillStyle = '#C9B98F';
                ctx.fillRect(x, y, matW, matH);

                // Horizontal woven fibers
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

                // Fabric border around each mat
                ctx.strokeStyle = '#777052';
                ctx.lineWidth = 8;
                ctx.strokeRect(x + 4, y + 4, matW - 8, matH - 8);
            }
        }

        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;

        const applyTexture = () => {
            const mesh = this.el.getObject3D('mesh');
            if (!mesh) return;

            const materials = Array.isArray(mesh.material)
                ? mesh.material
                : [mesh.material];

            materials.forEach((material) => {
                material.map = texture;
                material.color.set('#ffffff');
                material.roughness = 1;
                material.metalness = 0;
                material.needsUpdate = true;
            });
        };

        this.el.addEventListener('object3dset', applyTexture);
        applyTexture();
    }
});

// ============================================================
// SHARED HELPERS
// ============================================================
function say(message) {
    const status = document.querySelector('#status');
    if (status) status.setAttribute('value', message);
}

function groundHeight(x, z) {
    const overStandingTable =
        Math.abs(x - 0.05) < 0.4 &&
        Math.abs(z + 12.8) < 0.4;

    return overStandingTable ? 0.77 : 0;
}

// ============================================================
// BACKGROUND MUSIC
// ============================================================
AFRAME.registerComponent('background-music', {
    init: function () {
        this.unlocked = false;
        this.started = false;

        this.startMusic = () => {
            this.unlocked = true;

            const soundComponent = this.el.components.sound;
            if (!soundComponent || this.started) return;

            const audioContext = THREE.AudioContext.getContext();
            const resumeAudio = audioContext.state === 'suspended'
                ? audioContext.resume()
                : Promise.resolve();

            resumeAudio.then(() => {
                if (this.started || !this.el.components.sound) return;
                this.el.components.sound.playSound();
                this.started = true;
            }).catch((error) => {
                console.warn('Background music could not start yet:', error);
            });
        };

        document.addEventListener('click', this.startMusic);
        document.addEventListener('keydown', this.startMusic);
        this.el.sceneEl.addEventListener('enter-vr', this.startMusic);
        this.el.addEventListener('sound-loaded', this.startMusic);
    },

    remove: function () {
        document.removeEventListener('click', this.startMusic);
        document.removeEventListener('keydown', this.startMusic);
        this.el.sceneEl.removeEventListener('enter-vr', this.startMusic);
        this.el.removeEventListener('sound-loaded', this.startMusic);
    }
});

// ============================================================
// BIBLE PICK-UP / DROP
// ============================================================
AFRAME.registerComponent('pick-up', {
    schema: {
        halfHeight: { default: 0.05 }
    },

    init: function () {
        this.hand = null;
        this.speed = 0;
        this.pos = this.el.object3D.position;

        this.el.sceneEl.addEventListener('pinchstart', (e) => {
            const handData = QuestHands[e.detail.hand];
            if (!handData || this.hand) return;
            if (handData.tip.distanceTo(this.pos) > 0.12) return;

            this.hand = e.detail.hand;

            const pickupSound = this.el.components.sound__pickup;
            if (pickupSound) pickupSound.playSound();

            say('HOLDING IT');
        });

        this.el.sceneEl.addEventListener('pinchend', (e) => {
            if (this.hand !== e.detail.hand) return;

            this.hand = null;
            this.speed = 0;
            say('LET GO');
        });
    },

    tick: function (time, delta) {
        if (!delta) return;

        if (this.hand) {
            this.pos.copy(QuestHands[this.hand].tip);
            return;
        }

        const ground = groundHeight(this.pos.x, this.pos.z);
        const landY = ground + this.data.halfHeight;

        if (this.pos.y > landY) {
            this.speed += 9.8 * delta / 1000;
            this.pos.y -= this.speed * delta / 1000;

            if (this.pos.y <= landY) {
                this.pos.y = landY;
                this.speed = 0;

                const landSound = this.el.components.sound__land;
                if (landSound) landSound.playSound();
            }
        }
    }
});

// ============================================================
// QUEST HAND TRACKING + CONTROLLER INPUT
// ============================================================
const QuestHands = {
    left: {
        tip: new THREE.Vector3(),
        roomTip: new THREE.Vector3(),
        rotation: new THREE.Quaternion(),
        tracked: false,
        pinching: false
    },
    right: {
        tip: new THREE.Vector3(),
        roomTip: new THREE.Vector3(),
        rotation: new THREE.Quaternion(),
        tracked: false,
        pinching: false
    }
};

const PINCH_ON = 0.02;
const PINCH_OFF = 0.035;

AFRAME.registerComponent('quest-hands', {
    init: function () {
        const scene = this.el;
        this.matrix = new THREE.Matrix4();
        this.rigTurn = new THREE.Quaternion();

        // Wake the audio context after a user gesture.
        const wakeAudio = () => {
            const context = THREE.AudioContext.getContext();
            if (context.state === 'suspended') context.resume();
        };

        document.addEventListener('click', wakeAudio);
        document.addEventListener('keydown', wakeAudio);

        // Controller trigger acts like a pinch.
        scene.addEventListener('enter-vr', () => {
            const session = scene.xrSession;
            if (!session) return;

            session.addEventListener('selectstart', (e) => {
                if (!e.inputSource.hand) {
                    this.setPinch(e.inputSource.handedness, true);
                }
            });

            session.addEventListener('selectend', (e) => {
                if (!e.inputSource.hand) {
                    this.setPinch(e.inputSource.handedness, false);
                }
            });

            session.addEventListener('inputsourceschange', (e) => {
                e.removed.forEach((source) => {
                    this.setPinch(source.handedness, false);
                });
            });
        });

        // On a computer, hold SPACE to simulate a right-hand pinch.
        window.addEventListener('keydown', (e) => {
            if (e.code === 'Space' && !e.repeat) {
                this.setPinch('right', true);
            }
        });

        window.addEventListener('keyup', (e) => {
            if (e.code === 'Space') {
                this.setPinch('right', false);
            }
        });
    },

    setPinch: function (hand, on) {
        const handData = QuestHands[hand];
        if (!handData || handData.pinching === on) return;

        handData.pinching = on;
        this.el.emit(on ? 'pinchstart' : 'pinchend', { hand: hand });
    },

    toScene: function (handData) {
        handData.roomTip.copy(handData.tip);
        if (!this.rig) return;

        handData.tip.applyMatrix4(this.rig.matrixWorld);
        handData.rotation.premultiply(
            this.rig.getWorldQuaternion(this.rigTurn)
        );
    },

    tick: function () {
        const scene = this.el;
        const session = scene.xrSession;
        const frame = scene.frame;

        QuestHands.left.tracked = false;
        QuestHands.right.tracked = false;

        if (!(scene.is('vr-mode') || scene.is('ar-mode')) || !session || !frame) {
            return;
        }

        const referenceSpace = scene.renderer.xr.getReferenceSpace();
        if (!referenceSpace) return;

        const rigEl = document.querySelector('#rig');
        this.rig = rigEl ? rigEl.object3D : null;
        if (this.rig) this.rig.updateMatrixWorld();

        for (const source of session.inputSources) {
            const handData = QuestHands[source.handedness];
            if (!handData) continue;

            if (source.hand) {
                const indexTip = frame.getJointPose(
                    source.hand.get('index-finger-tip'),
                    referenceSpace
                );
                const thumbTip = frame.getJointPose(
                    source.hand.get('thumb-tip'),
                    referenceSpace
                );

                if (!indexTip || !thumbTip) continue;

                const a = indexTip.transform.position;
                const b = thumbTip.transform.position;

                handData.tip.set(a.x, a.y, a.z);

                const wrist = frame.getJointPose(
                    source.hand.get('wrist'),
                    referenceSpace
                );

                if (wrist) {
                    const orientation = wrist.transform.orientation;
                    handData.rotation.set(
                        orientation.x,
                        orientation.y,
                        orientation.z,
                        orientation.w
                    );
                }

                this.toScene(handData);
                handData.tracked = true;

                const gap = Math.hypot(
                    a.x - b.x,
                    a.y - b.y,
                    a.z - b.z
                );

                if (gap < PINCH_ON) {
                    this.setPinch(source.handedness, true);
                } else if (gap > PINCH_OFF) {
                    this.setPinch(source.handedness, false);
                }
            } else {
                // Controller tip: a point 5 cm in front of the controller.
                const pose = frame.getPose(source.targetRaySpace, referenceSpace);
                if (!pose) continue;

                handData.tip
                    .set(0, 0, -0.05)
                    .applyMatrix4(this.matrix.fromArray(pose.transform.matrix));

                const orientation = pose.transform.orientation;
                handData.rotation.set(
                    orientation.x,
                    orientation.y,
                    orientation.z,
                    orientation.w
                );

                this.toScene(handData);
                handData.tracked = true;
            }
        }
    }
});
