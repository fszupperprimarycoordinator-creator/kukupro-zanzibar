import {
  AmbientLight, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Vector2, Vector3, WebGLRenderer, type Material,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MAX_DRAWN, type SiteItem, type SiteModel } from './model'

/**
 * The 3D view. It knows nothing about records: it draws the model it is given
 * and reports taps. No textures or model files, so there is nothing more to
 * download, and a frame is drawn only when something changed, to save battery.
 */
export interface FarmScene {
  update(model: SiteModel): void
  /** Looks at one thing, from outside or with its roof off; null shows the whole farm. */
  look(id: string | null, inside: boolean): void
  turn(quarter: number): void
  zoom(factor: number): void
  dispose(): void
}
const drawnBirds = (birds: number) => Math.min(MAX_DRAWN, Math.max(0, birds))

const STATE = { urgent: '#b3261e', attention: '#c98a00', ok: '#3b7d3a', none: '#8b8f87' } as const
const FEATHER = { chotara: '#a8693a', kienyeji: '#6d4a2c', broiler: '#f6f3ea', layers: '#b9652c' } as const
const M = 0.01

type Part = [geometry: BufferGeometry, color: string, x?: number, y?: number, z?: number, turnY?: number]
/** One mesh for many simple shapes: one draw call instead of dozens. */
function merged(parts: Part[], material: Material): Mesh {
  const ready = parts.map(([g, color, x = 0, y = 0, z = 0, turn = 0]) => {
    const plain = g.index ? g.toNonIndexed() : g
    if (turn) plain.rotateY(turn)
    plain.translate(x, y, z)
    plain.deleteAttribute('uv')
    const c = new Color(color), n = plain.getAttribute('position').count
    plain.setAttribute('color', new Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3))
    if (plain !== g) g.dispose()
    return plain
  })
  const mesh = new Mesh(mergeGeometries(ready), material)
  ready.forEach((g) => g.dispose())
  return mesh
}
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d)
/** Two sloping sheets and the two triangular ends. */
function gable(w: number, d: number, base: number, rise: number): BufferGeometry {
  const [x, z, top] = [w / 2 + 0.4, d / 2 + 0.5, base + rise]
  const g = new BufferGeometry()
  const [a, b, c, e, r1, r2] = [[-x, base, z], [x, base, z], [x, base, -z], [-x, base, -z], [-x, top, 0], [x, top, 0]] as [number[], number[], number[], number[], number[], number[]]
  g.setAttribute('position', new Float32BufferAttribute([a, b, r2, a, r2, r1, c, e, r1, c, r1, r2, b, c, r2, e, a, r1].flat(), 3))
  g.computeVertexNormals()
  return g
}
/** The same arrangement every time for the same house. */
function dice(seed: string): () => number {
  let h = 2166136261
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return (h >>> 0) / 4294967296 }
}

export function createFarmScene(host: HTMLElement, on: { select(id: string): void; lost(): void }): FarmScene {
  const canvas = document.createElement('canvas')
  // Throws when the phone cannot do 3D; the screen then shows the map.
  const renderer = new WebGLRenderer({ canvas, antialias: devicePixelRatio < 2, powerPreference: 'low-power' })
  const labels = document.createElement('div')
  labels.className = 'labels3d'
  labels.setAttribute('aria-hidden', 'true')
  host.append(canvas, labels)

  const scene = new Scene()
  scene.background = new Color('#cfe6ec')
  const sun = new DirectionalLight('#fff4dc', 2.1)
  sun.position.set(40, 80, 30)
  scene.add(new AmbientLight('#ffffff', 0.7), new HemisphereLight('#dff1f5', '#cdb98a', 1.1), sun)
  const camera = new PerspectiveCamera(42, 1, 0.5, 4000)
  const controls = new OrbitControls(camera, canvas)
  controls.maxPolarAngle = Math.PI * 0.47
  controls.screenSpacePanning = false

  const lambert = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide })
  const flat = (color: string) => new MeshBasicMaterial({ color })
  const marks = { urgent: flat(STATE.urgent), attention: flat(STATE.attention), ok: flat(STATE.ok), none: flat(STATE.none) }
  const chosen = flat('#008a9c')
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

  interface Built { item: SiteItem; group: Group; roof: Mesh | null; mark: Mesh | null; label: HTMLElement; height: number; inside: Group | null }
  let world = new Group(), built = new Map<string, Built>(), shape = '', model: SiteModel | null = null
  let focus: { id: string | null; inside: boolean } = { id: null, inside: false }
  let frame = 0, last = 0, flight: { from: [Vector3, Vector3]; to: [Vector3, Vector3]; start: number } | null = null
  let ratio = Math.min(devicePixelRatio, 1.75), slow: number[] = []

  // ------------------------------------------------------------ drawing

  const draw = (now: number) => {
    frame = 0
    if (flight) {
      const k = Math.min(1, (now - flight.start) / 900), e = k * k * (3 - 2 * k)
      camera.position.lerpVectors(flight.from[0], flight.to[0], e)
      controls.target.lerpVectors(flight.from[1], flight.to[1], e)
      controls.update()
      if (k === 1) flight = null
    }
    // A weak phone gets a coarser picture rather than a jerky one.
    const gap = now - last
    last = now
    if (gap < 400) slow.push(gap)
    if (slow.length >= 24) {
      if (slow.reduce((a, b) => a + b, 0) / slow.length > 42 && ratio > 0.7) { ratio = Math.max(0.7, ratio * 0.75); renderer.setPixelRatio(ratio) }
      slow = []
    }
    renderer.render(scene, camera)
    placeLabels()
    host.dataset.calls = String(renderer.info.render.calls)
    host.dataset.triangles = String(renderer.info.render.triangles)
    if (flight) request()
  }
  const request = () => { frame ||= requestAnimationFrame(draw) }

  const spot = new Vector3()
  function placeLabels(): void {
    const taken: [number, number, number, number][] = []
    const w = host.clientWidth, h = host.clientHeight
    const rank = (b: Built) => (b.item.id === focus.id ? 0 : b.item.state === 'urgent' ? 1 : b.item.kind === 'house' ? 2 : 3)
    const shown = [...built.values()].sort((a, b) => rank(a) - rank(b))
    for (const b of shown) {
      spot.set(0, b.height, 0).applyMatrix4(b.group.matrixWorld).project(camera)
      const [lw, lh] = [b.label.offsetWidth, b.label.offsetHeight]
      const px = Math.round(((spot.x + 1) / 2) * w - lw / 2), py = Math.round(((1 - spot.y) / 2) * h - lh)
      // A house label may move aside a little rather than disappear.
      const tries: [number, number][] = b.item.kind === 'house' ? [[0, 0], [0, lh * 0.7], [-lw * 0.45, 0], [lw * 0.45, 0], [0, -lh], [-lw * 0.45, lh * 0.7], [lw * 0.45, lh * 0.7]] : [[0, 0]]
      const place = tries.map(([dx, dy]) => [Math.max(2, Math.min(w - lw - 2, Math.round(px + dx))), Math.max(2, Math.min(h - lh - 2, Math.round(py + dy)))] as const)
        .find(([x, y]) => !taken.some(([tx, ty, tw, th]) => x < tx + tw && x + lw > tx && y < ty + th && y + lh > ty))
      const minor = b.item.kind === 'path' || b.item.kind === 'tree'
      const hidden = spot.z > 1 || focus.inside || (minor && b.item.id !== focus.id) || px < -lw / 2 || px > w - lw / 2 || py < -lh || py > h - lh / 2 || !place
      // Hidden labels keep their size, so they can be measured next time.
      b.label.style.visibility = hidden ? 'hidden' : 'visible'
      if (!hidden && place) { const [x, y] = place; taken.push([x, y, lw, lh]); b.label.style.transform = `translate(${x}px, ${y}px)` }
    }
  }

  // ------------------------------------------------------------ building

  function clear(root: Object3D): void {
    root.traverse((o) => { if (o instanceof Mesh) { (o.geometry as BufferGeometry).dispose(); if (o instanceof InstancedMesh) o.dispose() } })
    root.removeFromParent()
  }

  function build(m: SiteModel): void {
    clear(world)
    labels.replaceChildren()
    world = new Group()
    built = new Map()
    const [W, D] = [m.width * M, m.depth * M]
    const ground: Part[] = [
      [new PlaneGeometry(Math.max(W, D) * 6, Math.max(W, D) * 6).rotateX(-Math.PI / 2), '#e3d3a5', 0, -0.06, 0],
      [new PlaneGeometry(W, D).rotateX(-Math.PI / 2), '#b9c48c', 0, 0, 0],
    ]
    // Fence along the plot, open where a gate stands on it.
    const gates = m.items.filter((i) => i.kind === 'gate')
    const side = (length: number, at: (t: number) => [number, number], turn: number) => {
      const n = Math.max(1, Math.round(length / 3)), step = length / n
      for (let i = 0; i <= n; i++) {
        const [x, z] = at(-length / 2 + i * step)
        const near = (px: number, pz: number) => gates.some((g) => Math.hypot(g.x * M - px, g.y * M - pz) < (g.width * M) / 2 + 0.2)
        if (!near(x, z)) ground.push([box(0.12, 1.5, 0.12), '#7b5a3a', x, 0.75, z])
        const [mx, mz] = at(-length / 2 + (i + 0.5) * step)
        if (i < n && !near(mx, mz)) for (const y of [0.55, 1.25]) ground.push([box(step, 0.07, 0.05), '#a5814f', mx, y, mz, turn])
      }
    }
    side(W, (t) => [t, -D / 2], 0); side(W, (t) => [t, D / 2], 0)
    side(D, (t) => [-W / 2, t], Math.PI / 2); side(D, (t) => [W / 2, t], Math.PI / 2)
    world.add(merged(ground, lambert))
    for (const item of m.items) {
      const group = new Group()
      const [w, d] = [item.width * M, item.depth * M]
      let roof: Mesh | null = null, mark: Mesh | null = null, height = 2.4
      const parts: Part[] = []
      const shed = (wall: string, top: string, h = 2.2) => { parts.push([box(w, h, d), wall, 0, h / 2, 0]); roof = merged([[gable(w, d, h, Math.min(1.4, d * 0.28)), top]], lambert); height = h + Math.min(1.4, d * 0.28) + 0.4 }
      switch (item.kind) {
        case 'house': {
          // Open sides with a low wall and netting posts, as houses are built in a hot climate.
          const h = 2.6, n = Math.max(2, Math.round(w / 3)), rise = Math.min(2.4, d * 0.3)
          parts.push([box(w, 0.12, d), '#d9ccb0', 0, 0.06, 0])
          for (const z of [-d / 2, d / 2]) parts.push([box(w, 0.8, 0.15), '#f2ead6', 0, 0.4, z], [box(w, 0.12, 0.12), '#8a6b45', 0, h, z])
          for (const x of [-w / 2, w / 2]) parts.push([box(0.15, 0.8, d), '#f2ead6', x, 0.4, 0], [box(0.12, 0.12, d), '#8a6b45', x, h, 0])
          for (let i = 0; i <= n; i++) for (const z of [-d / 2, d / 2]) parts.push([box(0.14, h, 0.14), '#8a6b45', -w / 2 + (i * w) / n, h / 2, z])
          roof = merged([[gable(w, d, h, rise), item.color]], lambert)
          height = h + rise + 0.6
          mark = new Mesh(new PlaneGeometry(w + 1.6, d + 1.6).rotateX(-Math.PI / 2), marks[item.state])
          mark.position.y = 0.03
          break
        }
        case 'gate': parts.push([box(0.3, 2.4, 0.3), '#0b4a5c', -w / 2, 1.2, 0], [box(0.3, 2.4, 0.3), '#0b4a5c', w / 2, 1.2, 0], [box(w, 0.35, 0.15), '#e2b11b', 0, 2.3, 0], [box(w * 0.46, 1.4, 0.06), '#3f7d8c', -w * 0.25, 0.8, 0.1]); break
        case 'water_tank': { const r = Math.min(w, d) / 2; parts.push([box(w, 1.2, d), '#b9b2a0', 0, 0.6, 0], [new CylinderGeometry(r * 0.9, r * 0.9, r * 2, 12), '#2b3b44', 0, 1.2 + r, 0]); height = 1.8 + r * 2; break }
        case 'utility': shed('#d8cfc0', '#6b7a80'); break
        case 'feed_store': shed('#e9dcc0', '#8a5a2b', 2.6); break
        case 'egg_point': shed('#fbf3df', '#c2571a'); break
        case 'isolation': shed('#ece7e0', '#8d3a34'); break
        case 'footbath': parts.push([box(w, 0.2, d), '#a9a496', 0, 0.1, 0], [box(w * 0.8, 0.06, d * 0.8), '#5aa9b5', 0, 0.2, 0]); height = 0.9; break
        case 'waste': parts.push([box(w, 0.5, 0.2), '#a9a496', 0, 0.25, -d / 2], [box(0.2, 0.5, d), '#a9a496', -w / 2, 0.25, 0], [box(0.2, 0.5, d), '#a9a496', w / 2, 0.25, 0], [new ConeGeometry(Math.min(w, d) * 0.4, 1, 7), '#5c4630', 0, 0.5, 0]); height = 1.6; break
        case 'path': parts.push([box(w, 0.04, d), '#d9c48f', 0, 0.04, 0]); height = 0.6; break
        case 'tree': {
          // A coconut palm.
          const r = Math.min(w, d) / 2, h = 5
          parts.push([new CylinderGeometry(0.13, 0.22, h, 6), '#8b7355', 0, h / 2, 0])
          for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2, leaf = new ConeGeometry(0.28, r * 1.5, 3).rotateZ(Math.PI / 2 + 0.45).translate(-r * 0.68, -0.25, 0); parts.push([leaf, i % 2 ? '#3f7a3a' : '#54923f', 0, h, 0, a]) }
          height = h + 0.6
        }
      }
      if (parts.length) group.add(merged(parts, lambert))
      if (roof) group.add(roof)
      if (mark) group.add(mark)
      group.position.set(item.x * M, 0, item.y * M)
      group.rotation.y = (-item.turn * Math.PI) / 180
      group.userData.id = item.id
      world.add(group)
      const label = document.createElement('div')
      label.addEventListener('click', () => on.select(item.id))
      labels.append(label)
      built.set(item.id, { item, group, roof, mark, label, height, inside: null })
    }
    scene.add(world)
    world.updateMatrixWorld(true)
    controls.maxDistance = Math.max(W, D) * 2.5
    controls.minDistance = 4
  }

  /** Feeders, drinkers and nests are drawn for orientation; the birds are a sample. */
  function furnish(b: Built): void {
    if (b.inside) clear(b.inside)
    const g = (b.inside = new Group())
    const { item } = b, w = item.width * M, d = item.depth * M
    const many = (geometry: BufferGeometry, color: string, places: Matrix4[]) => {
      if (!places.length) return geometry.dispose()
      const mesh = new InstancedMesh(geometry, solid(color), places.length)
      places.forEach((p, i) => mesh.setMatrixAt(i, p))
      g.add(mesh)
    }
    const at = (x: number, y: number, z: number, turn = 0) => new Matrix4().makeRotationY(turn).setPosition(x, y, z)
    const n = Math.max(1, Math.min(10, Math.floor(w / 3)))
    const along = Array.from({ length: n }, (_, i) => -w / 2 + ((i + 0.5) * w) / n)
    many(new CylinderGeometry(0.22, 0.32, 0.4, 8), '#c2571a', along.map((x) => at(x, 0.32, -d * 0.2)))
    many(new CylinderGeometry(0.12, 0.28, 0.45, 8), '#2f8fb0', along.map((x) => at(x, 0.34, d * 0.2)))
    if (item.nests) many(box(Math.min(1.6, (w / n) * 0.8), 0.7, 0.5), '#a5814f', along.map((x) => at(x, 0.47, -d / 2 + 0.4)))
    const count = drawnBirds(item.birds)
    if (count > 0 && item.group) {
      const hen = merged([
        [new IcosahedronGeometry(0.17, 0).scale(1.35, 1, 1), FEATHER[item.group], 0, 0.26, 0], [new IcosahedronGeometry(0.09, 0), FEATHER[item.group], 0.22, 0.45, 0],
        [new ConeGeometry(0.035, 0.09, 4).rotateZ(-Math.PI / 2), '#d99a1c', 0.33, 0.44, 0], [box(0.09, 0.05, 0.03), '#b3261e', 0.22, 0.55, 0], [new ConeGeometry(0.1, 0.24, 4).rotateZ(1), '#3b2a1c', -0.25, 0.36, 0],
      ], lambert)
      const roll = dice(item.id), mesh = new InstancedMesh(hen.geometry, lambert, count)
      for (let i = 0; i < count; i++) mesh.setMatrixAt(i, at((roll() - 0.5) * Math.max(0.2, w - 1), 0.12, (roll() - 0.5) * Math.max(0.2, d - 1.2), roll() * 6.28))
      g.add(mesh)
    }
    b.group.add(g)
  }
  const paints = new Map<string, MeshLambertMaterial>()
  const solid = (color: string) => { let p = paints.get(color); if (!p) paints.set(color, (p = new MeshLambertMaterial({ color, flatShading: true }))); return p }

  // ------------------------------------------------------------ looking around

  function fly(target: Vector3, position: Vector3): void {
    if (calm) { controls.target.copy(target); camera.position.copy(position); controls.update(); flight = null } else flight = { from: [camera.position.clone(), controls.target.clone()], to: [position, target], start: performance.now() }
    request()
  }
  function overview(): [Vector3, Vector3] {
    const [W, D] = [model!.width * M, model!.depth * M]
    // Far enough back for the longer side to fit, also on a narrow phone.
    const fit = Math.max(W / Math.min(1.6, camera.aspect), D) * 1.12
    return [new Vector3(0, 0, D * 0.04), new Vector3(W * 0.1, fit * 0.85, fit * 0.95)]
  }
  function look(id: string | null, inside: boolean, now = false): void {
    const b = id ? built.get(id) : undefined
    focus = { id: b ? id : null, inside: inside && b?.item.kind === 'house' }
    for (const x of built.values()) {
      const open = focus.inside && x === b
      if (x.roof) x.roof.visible = !open
      if (open) furnish(x); else if (x.inside) { clear(x.inside); x.inside = null }
      if (x.mark) x.mark.material = x === b && !open ? chosen : marks[x.item.state]
      x.label.classList.toggle('on', x === b)
    }
    let [target, position] = overview()
    if (b) {
      const size = Math.max(b.item.width, b.item.depth, 300) * M
      target = new Vector3(b.item.x * M, focus.inside ? 0.4 : 1, b.item.y * M)
      const back = (focus.inside ? size * 1.05 : size * 1.9 + 6) / Math.min(1, camera.aspect)
      position = target.clone().add(new Vector3(back * 0.25, back * (focus.inside ? 0.95 : 0.62), back * (focus.inside ? 0.62 : 0.85)))
    }
    if (now) { controls.target.copy(target); camera.position.copy(position); controls.update(); request() } else fly(target, position)
  }

  function resize(): void {
    const w = host.clientWidth, h = host.clientHeight
    if (!w || !h) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
    request()
  }
  const watch = new ResizeObserver(resize)
  watch.observe(host)

  controls.addEventListener('change', () => {
    // Keep the farm in sight.
    if (model) { const [x, z] = [model.width * M / 2, model.depth * M / 2]; controls.target.set(Math.min(x, Math.max(-x, controls.target.x)), Math.max(0, controls.target.y), Math.min(z, Math.max(-z, controls.target.z))) }
    request()
  })
  controls.addEventListener('start', () => { flight = null })

  // A tap selects; a drag only turns the view.
  let down: [number, number] | null = null
  const ray = new Raycaster()
  canvas.addEventListener('pointerdown', (e) => { down = e.isPrimary ? [e.clientX, e.clientY] : null })
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera)
    for (const hit of ray.intersectObjects([...built.values()].map((b) => b.group), true)) {
      if (!hit.object.visible) continue
      let o: Object3D | null = hit.object
      while (o && !o.userData.id) o = o.parent
      if (o) return on.select(o.userData.id as string)
    }
  })
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (!gone) on.lost() })
  let gone = false

  return {
    update(next) {
      const first = !model
      model = next
      const key = JSON.stringify([next.width, next.depth, next.items.map((i) => [i.id, i.kind, i.x, i.y, i.width, i.depth, i.turn, i.color, i.nests])])
      const changed = key !== shape
      if (changed) { shape = key; build(next) }
      for (const item of next.items) {
        const b = built.get(item.id)!
        const birds = b.item.birds !== item.birds
        b.item = item
        if (b.mark && !(focus.id === item.id && !focus.inside)) b.mark.material = marks[item.state]
        b.label.className = `label3d ${item.state}${focus.id === item.id ? ' on' : ''}${item.kind === 'house' ? '' : ' small'}`
        b.label.replaceChildren(...[item.title, ...item.short].map((text, i) => { const e = document.createElement(i ? 'span' : 'strong'); e.textContent = text; return e }))
        if (b.inside && birds) furnish(b)
      }
      if (first) { resize(); look(null, false, true) } else if (changed) look(focus.id, focus.inside, true)
      request()
    },
    look: (id, inside) => look(id, inside),
    turn(quarter) { const o = camera.position.clone().sub(controls.target).applyAxisAngle(new Vector3(0, 1, 0), (quarter * Math.PI) / 4); fly(controls.target.clone(), controls.target.clone().add(o)) },
    zoom(factor) { const o = camera.position.clone().sub(controls.target); fly(controls.target.clone(), controls.target.clone().add(o.setLength(Math.min(controls.maxDistance, Math.max(controls.minDistance, o.length() * factor))))) },
    dispose() {
      gone = true
      cancelAnimationFrame(frame)
      watch.disconnect()
      controls.dispose()
      clear(world)
      for (const m of [lambert, chosen, ...Object.values(marks), ...paints.values()]) m.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      labels.remove()
    },
  }
}
