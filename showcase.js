import * as THREE from './assets/vendor/three.module.js';
import { OrbitControls } from './assets/vendor/OrbitControls.js';
import { GLTFLoader } from './assets/vendor/GLTFLoader.js';

const base = 'assets/showcase/';
const byId = (id) => document.getElementById(id);
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const assetCache = new Map();
const loader = new GLTFLoader();
const loadModel = (file) => {
  if (!assetCache.has(file)) assetCache.set(file, loader.loadAsync(base + file));
  return assetCache.get(file);
};

async function decodeHumanMotion(response, clip, compressed) {
  if (!compressed) return response.arrayBuffer();
  const bytes = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const count = clip.humanFrames * clip.humanVertexCount * 3;
  if (bytes.length !== count * 2) throw new Error('Incompatible compressed human motion');
  const values = new Uint16Array(count), stride = clip.humanVertexCount * 3;
  for (let k = 0; k < count; k++) {
    const delta = bytes[k] | (bytes[k + count] << 8);
    values[k] = delta + (k < stride ? 0 : values[k - stride]);
  }
  return values.buffer;
}

export async function startExplorer() {
  const stage = byId('explorer-stage');
  const canvasHost = byId('explorer-canvas');
  const poster = byId('explorer-poster');
  const status = byId('explorer-status');
  const select = byId('demo-select');
  const familyButtons = [...document.querySelectorAll('[data-family]')];
  const thumbnails = byId('demo-thumbnails');
  const play = byId('trajectory-play');
  const slider = byId('trajectory-time');
  const speed = byId('trajectory-speed');
  const readout = byId('trajectory-readout');
  const reset = byId('reset-view');
  const fallback = byId('explorer-fallback');
  const response = await fetch(base + 'paired-manifest.json?v=7');
  if (!response.ok) throw new Error('Demonstrations could not be loaded.');
  const manifest = await response.json();
  const clips = manifest.clips.filter((item) => !item.task.startsWith('19_'));
  let family = 'in_hand_rotation';
  let clip;
  let actors = [];
  let referenceObject;
  let revision = 0, time = 0, last = null, visible = true, playing = false, loaded = false;
  let renderer, scenes = [], camera, controls;
  let webglAvailable = true;
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();

  function setStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }
  function setPlaying(value) {
    playing = Boolean(value && loaded);
    play.textContent = playing ? 'Pause' : 'Play';
    play.setAttribute('aria-label', playing ? 'Pause trajectory' : 'Play trajectory');
    last = null;
  }
  function setTime(value) {
    time = Math.max(0, Math.min(clip.duration, value));
    slider.value = String(time);
    readout.textContent = `${time.toFixed(1)} / ${clip.duration.toFixed(1)} s`;
    if (!webglAvailable || !loaded) return;
    actors.forEach((actor, side) => {
      const fps = side === 0 ? clip.referenceFps : clip.fps;
      const frames = side === 0 ? clip.referenceFrames : clip.frames;
      const frame = Math.min(frames - 1, time * fps);
      const i = Math.floor(frame), j = Math.min(i + 1, frames - 1), blend = frame - i;
      const count = actor.nodes.length + 1;
      for (let n = 0; n < count; n++) {
        const mesh = n === actor.nodes.length ? actor.object : actor.nodes[n];
        const a = (i * count + n) * 7, b = (j * count + n) * 7;
        const poses = actor.poses;
        mesh.position.set(
          THREE.MathUtils.lerp(poses[a], poses[b], blend),
          THREE.MathUtils.lerp(poses[a + 1], poses[b + 1], blend),
          THREE.MathUtils.lerp(poses[a + 2], poses[b + 2], blend),
        );
        qa.fromArray(poses, a + 3); qb.fromArray(poses, b + 3);
        mesh.quaternion.copy(qa).slerp(qb, blend);
      }
    });
    const human = actors[0].human;
    const humanFrame = Math.min(clip.humanFrames - 1, time * clip.humanFps);
    const hi = Math.floor(humanFrame), hj = Math.min(hi + 1, clip.humanFrames - 1), blend = humanFrame - hi;
    const position = human.geometry.getAttribute('position');
    const packed = actors[0].humanValues, stride = clip.humanVertexCount * 3;
    for (let k = 0; k < stride; k++) {
      const axis = k % 3;
      position.array[k] = clip.humanBoundsMin[axis] +
        THREE.MathUtils.lerp(packed[hi * stride + k], packed[hj * stride + k], blend) * clip.humanBoundsScale[axis];
    }
    position.needsUpdate = true;
    human.geometry.computeVertexNormals();
    // The original reference object follows the same timestamp as the human demonstration.
    referenceObject.position.copy(actors[0].object.position);
    referenceObject.quaternion.copy(actors[0].object.quaternion);
  }

  function resetCamera() {
    if (!clip || !webglAvailable) return;
    controls.target.fromArray(clip.center);
    const portraitFit = Math.max(1, (800 / 608) / camera.aspect);
    camera.position.fromArray(clip.center).add(new THREE.Vector3().fromArray(clip.cameraOffset).multiplyScalar(portraitFit));
    controls.minDistance = Math.max(.06, clip.distance * .24);
    controls.maxDistance = clip.distance * 4;
    controls.update();
  }
  function initialize3D() {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0xffffff, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    canvasHost.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Drag to rotate the Sharpa hand and object; pinch or scroll to zoom.');
    renderer.domElement.setAttribute('role', 'img');
    scenes = [new THREE.Scene(), new THREE.Scene()];
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    camera = new THREE.PerspectiveCamera(45, 1, .005, 20);
    camera.up.set(0, 0, 1);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = .12;
    controls.enablePan = true;
    scenes.forEach((scene) => {
      scene.add(new THREE.HemisphereLight(0xffffff, 0xc4c8ce, 2.8));
      const key = new THREE.DirectionalLight(0xffffff, 2.2);
      key.position.set(1, -1.5, 2.6);
      key.castShadow = true;
      const shadowSize = window.matchMedia('(max-width: 760px)').matches ? 1024 : 2048;
      key.shadow.mapSize.set(shadowSize, shadowSize);
      key.shadow.camera.near = .01; key.shadow.camera.far = 10;
      key.shadow.bias = -.00015; key.shadow.normalBias = .0005;
      key.shadow.radius = 3;
      scene.add(key, key.target);
      scene.userData.key = key;
      const fill = new THREE.DirectionalLight(0xffffff, 1.2);
      fill.position.set(-2, 1, 2); scene.add(fill);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: .2 }));
      floor.receiveShadow = true; scene.add(floor); scene.userData.floor = floor;
    });
    const resize = () => {
      const width = stage.clientWidth, height = stage.clientHeight;
      renderer.setSize(width, height, false);
      camera.aspect = width / 2 / height; camera.updateProjectionMatrix();
      if (loaded) resetCamera();
    };
    new ResizeObserver(resize).observe(stage); resize();
    renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault(); loaded = false; setPlaying(false);
      setStatus('3D is paused. Reload this page to restore the view.');
      poster.hidden = false;
    });
    renderer.setAnimationLoop((now) => {
      if (!visible || document.hidden || !loaded) { last = null; return; }
      if (last !== null && playing) setTime((time + Math.min((now - last) / 1000, .1) * Number(speed.value)) % clip.duration);
      last = now;
      controls.update();
      const width = stage.clientWidth, height = stage.clientHeight;
      const split = Math.floor(width / 2);
      renderer.setScissorTest(true);
      scenes.forEach((scene, side) => {
        const x = side === 0 ? 0 : split;
        const w = side === 0 ? split : width - split;
        renderer.setViewport(x, 0, w, height);
        renderer.setScissor(x, 0, w, height);
        renderer.render(scene, camera);
      });
      renderer.setScissorTest(false);
    });
  }
  try { initialize3D(); }
  catch (error) {
    webglAvailable = false;
    canvasHost.hidden = true;
    fallback.hidden = false;
    byId('trajectory-play').parentElement.hidden = true;
  }

  function updateSelection() {
    familyButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.family === family)));
    const options = clips.filter((item) => item.family === family);
    select.replaceChildren(...options.map((item) => new Option(item.label, item.id)));
    if (clip?.family === family) select.value = clip.id;
    const featured = [];
    for (const item of options) if (!featured.some((previous) => previous.task === item.task)) featured.push(item);
    thumbnails.replaceChildren(...featured.map((item) => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.clip = item.id;
      button.setAttribute('aria-pressed', String(clip?.id === item.id));
      button.setAttribute('aria-label', `Play ${item.label}`);
      const image = new Image(); image.src = base + item.thumbnail; image.alt = ''; image.loading = 'lazy'; image.width = 130; image.height = 84;
      const label = document.createElement('span'); label.textContent = item.label;
      button.append(image, label);
      button.addEventListener('click', () => loadClip(item.id));
      return button;
    }));
  }

  async function loadClip(id) {
    const ticket = ++revision;
    clip = clips.find((item) => item.id === id);
    family = clip.family;
    loaded = false; setPlaying(false);
    play.disabled = true; slider.disabled = true; reset.disabled = true;
    time = 0;
    updateSelection();
    poster.src = base + clip.pairedPoster;
    poster.alt = `Sharpa hand: ${clip.label.toLowerCase()}`;
    poster.hidden = false;
    byId('demo-title').textContent = clip.label;
    slider.max = String(clip.duration); slider.value = '0';
    readout.textContent = `0.0 / ${clip.duration.toFixed(1)} s`;
    speed.value = String(clip.defaultSpeed || 1);
    if (!webglAvailable) {
      fallback.src = base + clip.pairedVideo; fallback.poster = base + clip.pairedPoster;
      fallback.playbackRate = 1;
      setStatus('3D is unavailable in this browser. You can watch the recorded replay.');
      return;
    }
    setStatus('Loading interactive 3D…');
    actors.forEach((actor, i) => {
      scenes[i].remove(actor.hand, actor.object);
      if (actor.human) { scenes[i].remove(actor.human); actor.human.geometry.dispose(); actor.human.material.dispose(); }
    });
    if (referenceObject) scenes[1].remove(referenceObject);
    actors = [];
    try {
      const selected = clip;
      const compressed = Boolean(selected.humanMotionCompressed && typeof DecompressionStream !== 'undefined');
      const [handAsset, objectAsset, motionResponse, referenceResponse, humanResponse, facesResponse] = await Promise.all([
        loadModel(selected.hand), loadModel(selected.object), fetch(base + selected.motion), fetch(base + selected.referenceMotion), fetch(base + (compressed ? selected.humanMotionCompressed : selected.humanMotion)), fetch(base + selected.humanFaces),
      ]);
      if (!motionResponse.ok || !referenceResponse.ok || !humanResponse.ok || !facesResponse.ok) throw new Error('Motion unavailable');
      const [motionBuffer, referenceBuffer, humanBuffer, facesBuffer] = await Promise.all([
        motionResponse.arrayBuffer(), referenceResponse.arrayBuffer(), decodeHumanMotion(humanResponse, selected, compressed), facesResponse.arrayBuffer(),
      ]);
      if (ticket !== revision) return;
      actors = [referenceBuffer, motionBuffer].map((buffer, side) => {
        const hand = handAsset.scene.clone(true);
        const nodes = selected.nodes.map((name) => hand.getObjectByName(name));
        const poses = new Float32Array(buffer);
        const frames = side === 0 ? selected.referenceFrames : selected.frames;
        if (nodes.some((node) => !node) || poses.length !== frames * (nodes.length + 1) * 7) throw new Error('Incompatible motion');
        const object = new THREE.Group();
        const originalModel = objectAsset.scene.clone(true);
        originalModel.scale.setScalar(selected.objectScale);
        object.add(originalModel);
        [hand, object].forEach((group) => group.traverse((mesh) => {
          if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; }
        }));
        const scene = scenes[side];
        scene.add(hand, object);
        scene.userData.floor.position.z = selected.floorZ;
        const key = scene.userData.key;
        key.target.position.fromArray(selected.center);
        key.position.copy(key.target.position).add(new THREE.Vector3(1, -1.5, 2.6));
        const extent = Math.max(.25, selected.distance * .9);
        Object.assign(key.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent });
        key.shadow.camera.updateProjectionMatrix();
        return { hand, object, nodes, poses };
      });
      const humanGeometry = new THREE.BufferGeometry();
      humanGeometry.setIndex(new THREE.BufferAttribute(new Uint16Array(facesBuffer), 1));
      humanGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(selected.humanVertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage));
      const human = new THREE.Mesh(humanGeometry, new THREE.MeshStandardMaterial({ color: 0xc9957f, roughness: .68, metalness: 0 }));
      human.castShadow = true; human.receiveShadow = true; human.frustumCulled = false;
      actors[0].hand.visible = false;
      actors[0].human = human; actors[0].humanValues = new Uint16Array(humanBuffer);
      if (actors[0].humanValues.length !== selected.humanFrames * selected.humanVertexCount * 3) throw new Error('Incompatible human motion');
      scenes[0].add(human);
      referenceObject = actors[1].object.clone(true);
      const referenceMaterial = new THREE.MeshStandardMaterial({ color: 0xb69ae8, transparent: true, opacity: .48, depthWrite: false, roughness: .7 });
      referenceObject.traverse((mesh) => { if (mesh.isMesh) { mesh.material = referenceMaterial; mesh.castShadow = false; mesh.receiveShadow = false; mesh.renderOrder = 2; } });
      scenes[1].add(referenceObject);
      loaded = true;
      resetCamera(); setTime(0);
      poster.hidden = true; fallback.hidden = true;
      canvasHost.hidden = false;
      play.parentElement.hidden = false;
      setStatus('');
      play.disabled = false; slider.disabled = false; reset.disabled = false;
      setPlaying(!motionPreference.matches);
    } catch (error) {
      if (ticket !== revision) return;
      setPlaying(false);
      setStatus('The 3D view could not load. Watch the recorded replay below.');
      canvasHost.hidden = true;
      play.parentElement.hidden = true;
      fallback.src = base + clip.pairedVideo; fallback.poster = base + clip.pairedPoster;
      fallback.hidden = false;
    }
  }

  play.addEventListener('click', () => setPlaying(!playing));
  slider.addEventListener('input', () => { setPlaying(false); setTime(Number(slider.value)); });
  speed.addEventListener('change', () => { last = null; });
  reset.addEventListener('click', resetCamera);
  select.addEventListener('change', () => loadClip(select.value));
  familyButtons.forEach((button) => button.addEventListener('click', () => {
    const target = clips.find((item) => item.family === button.dataset.family);
    if (target && family !== button.dataset.family) loadClip(target.id);
  }));
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; last = null; }, { threshold: .05 }).observe(stage);
  document.addEventListener('visibilitychange', () => { last = null; });
  await loadClip(manifest.default);
}
