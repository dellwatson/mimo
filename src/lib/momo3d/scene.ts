import * as THREE from 'three'
import { clamp, createPoser } from '@/lib/momo-pose'
import type { MascotRenderer } from '@/state/mascot'
import { buildMomo } from './build'
import type { FurColor } from './furs'

// The 3D momo renderer. Each frame it takes one pose from the pose engine
// (src/lib/momo-pose.ts) and sets the joints and shape keys from it. The 2D
// renderer (src/lib/momo2d/scene.ts) draws the same pose on a 2D canvas.

const ARM_REST = 1.25
const smooth = (a: number, b: number, v: number) => THREE.MathUtils.smoothstep(v, a, b)

export interface MomoOptions {
  /** CSS size of the square canvas. */
  size: number
  fur?: FurColor
  /** Accessory ids momo wears (accessories.ts). */
  wear?: readonly string[]
}

/** Puts a 3D momo canvas into `host`. Throws when the browser has no WebGL 2. */
export function createMomo(host: HTMLElement, { size, fur, wear }: MomoOptions): MascotRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(size, size)
  renderer.setClearColor(0x000000, 0)
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  canvas.style.touchAction = 'manipulation'
  host.appendChild(canvas)

  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight('#ffffff', '#e2c4c4', 1.7))
  const sun = new THREE.DirectionalLight('#ffffff', 1.6)
  sun.position.set(-2, 3, 4)
  scene.add(sun)

  const camera = new THREE.PerspectiveCamera(29, 1, 0.1, 50)
  camera.position.set(0, 1.5, 6.2)
  camera.lookAt(0, 1.3, 0)

  const rig = buildMomo(size >= 120 ? 28 : 18, fur, wear)
  scene.add(rig.root, rig.shadow)

  const poser = createPoser(canvas)
  const mouthPos = rig.mouth.position.clone()
  const mouthRot = rig.mouth.quaternion.clone()
  let prevY = 0

  function frame() {
    const o = poser.step()

    // Pose to joints and shape keys.
    rig.root.position.y = o.y
    rig.body.scale.set(1 + o.squash * 0.6, 1 - o.squash, 1 + o.squash * 0.6)
    rig.body.rotation.set(o.lean - o.lookY * 0.12, o.turn + o.lookX * 0.28, -o.tilt)
    // A paw in front of the body: the model has no elbow, so the arm goes into the fur
    // and a free paw comes out of it and moves to its place.
    ;[-1, 1].forEach((side, i) => {
      const f = clamp(i === 0 ? o.handLF : o.handRF, 0, 1)
      const x = i === 0 ? o.handLX : o.handRX
      const y = i === 0 ? o.handLY : o.handRY
      const arm = rig.arms[i]
      arm.rotation.z = side * (ARM_REST + (i === 0 ? o.armL : o.armR))
      arm.scale.setScalar(Math.max(0.001, 1 - smooth(0.15, 0.6, f)))
      const paw = rig.paws[i]
      paw.visible = f > 0.03
      if (!paw.visible) return
      // On the body, the paw sits on the fur. Outside the body outline, it stays beside the body.
      const z = Math.max(0.1, Math.sqrt(Math.max(0, 1 - x * x - (y / 0.96) ** 2)) * 0.94) + 0.3
      const e = smooth(0, 1, f)
      paw.position.set(side * 1.2 + (x - side * 1.2) * e, -0.25 + (y + 0.25) * e, 0.12 + (z - 0.12) * e)
      paw.scale.setScalar(smooth(0.03, 0.6, f))
    })
    rig.legs[0].rotation.x = o.y * 0.6
    rig.legs[1].rotation.x = o.y * 0.6
    rig.legs[0].position.y = rig.legs[1].position.y = 0.5 - o.squash * 0.12

    rig.eyes.forEach((e, i) => {
      const s = o.eyeSize * (i === 0 ? 1 + o.eyeL : 1)
      e.socket.scale.set(s, s * Math.max(0.06, o.eyeOpen), s)
      // A wink closes one eye into the same arc as a smiling eye.
      e.lid.lid.value = clamp(o.lid, 0, 1)
      e.lid.tilt.value = (i === 0 ? -1 : 1) * o.lidTilt
      e.lid.smile.value = Math.max(clamp(o.eyeSmile, 0, 1), clamp(i === 0 ? -o.wink : o.wink, 0, 1))
      const shine = 1 + 0.5 * o.sparkle
      e.shines[0].scale.setScalar(0.028 * shine)
      e.shines[1].scale.setScalar(0.013 * shine)
      e.iris.scale.setScalar(o.pupil)
      e.iris.position.set(o.lookX * 0.028, o.lookY * 0.024, 0)
    })
    rig.brows.forEach((b, i) => {
      const side = i === 0 ? 1 : -1
      b.position.copy(rig.browBase[i])
      b.translateY(o.browY + (i === 0 ? o.browL : 0) + (o.eyeOpen - 1) * 0.02 - clamp(o.lid, 0, 1) * 0.03)
      b.children[0].rotation.z = side * o.browTilt
    })
    rig.mouth.position.copy(mouthPos)
    rig.mouth.quaternion.copy(mouthRot)
    rig.mouth.translateX(o.mouthX)
    rig.mouth.rotateZ(o.mouthTilt)
    const inf = rig.mouth.morphTargetInfluences!
    inf[0] = THREE.MathUtils.clamp(o.smile, 0, 1.3)
    inf[1] = THREE.MathUtils.clamp(o.frown, 0, 1)
    inf[2] = THREE.MathUtils.clamp(o.open, 0, 1.2)
    inf[3] = THREE.MathUtils.clamp(o.oh, 0, 1)
    rig.cheeks.forEach((c) => ((c.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(o.blush, 0, 1)))

    // Marks.
    const tear = clamp(o.tear, 0, 1)
    rig.tears.forEach((m) => {
      m.visible = tear > 0.02
      m.scale.set(0.05 * tear, 0.062 * tear, 0.03 * tear)
    })
    rig.sweat.visible = o.sweat > 0.02
    ;(rig.sweat.material as THREE.Material).opacity = clamp(o.sweat, 0, 1)
    const now = performance.now() / 1000
    rig.sparkles.forEach((m, i) => {
      m.visible = o.sparkle > 0.02
      ;(m.material as THREE.Material).opacity = clamp(o.sparkle, 0, 1) * (0.65 + 0.35 * Math.sin(now * 5 + i * 2))
    })

    const s = 1 + o.y * 0.8
    rig.shadow.scale.set(1 / s, 1 / s, 1)
    ;(rig.shadow.material as THREE.MeshBasicMaterial).opacity = 1 / s

    // Fur lags behind the motion and hangs a little.
    const vy = (o.y - prevY) / Math.max(poser.dt, 1e-3)
    prevY = o.y
    for (const f of rig.furs) f.pull.set(-o.tilt * 0.6, THREE.MathUtils.clamp(-0.3 - vy * 0.2, -1, 0.5), 0)

    renderer.render(scene, camera)
  }

  let paused = false
  const loop = () => renderer.setAnimationLoop(paused ? null : frame)
  loop()

  return {
    set: poser.set,
    play: poser.play,
    pause(on) {
      if (on === paused) return
      paused = on
      poser.skip() // skip the paused time
      loop()
    },
    dispose() {
      renderer.setAnimationLoop(null)
      poser.dispose()
      rig.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
