import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const container = document.getElementById('viewer-canvas-container');
const statusEl = document.getElementById('viewer-status');
const distanceSlider = document.getElementById('distance-slider');
const distanceValueEl = document.getElementById('distance-value');
const speedSlider = document.getElementById('speed-slider');
const speedValueEl = document.getElementById('speed-value');
const replayBtn = document.getElementById('replay-btn');

if (container) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const initialWidth = container.clientWidth || 720;
  const initialHeight = container.clientHeight || 720;

  const camera = new THREE.PerspectiveCamera(36, initialWidth / initialHeight, 0.1, 100);
  camera.position.set(2.4, 1.35, 3.6);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(initialWidth, initialHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.screenSpacePanning = false;
  controls.enableZoom = true;
  controls.minDistance = 1.7;
  controls.maxDistance = 8.5;
  controls.target.set(0, 0, 0);
  controls.touches = {
    ONE: THREE.TOUCH.ROTATE,
    TWO: THREE.TOUCH.DOLLY_ROTATE,
  };
  controls.update();
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x475569, 1.7);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff6e5, 2.7);
  keyLight.position.set(4.5, 6.5, 4.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x3b82f6, 1.55);
  rimLight.position.set(-4.5, 3.2, -3.5);
  scene.add(rimLight);

  const warmFill = new THREE.DirectionalLight(0xff4d6d, 0.75);
  warmFill.position.set(2.4, -1.2, -3.8);
  scene.add(warmFill);
  const stageFloor = new THREE.Mesh(
    new THREE.CircleGeometry(6.6, 96),
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.78,
      metalness: 0.15,
    })
  );
  stageFloor.rotation.x = -Math.PI / 2;
  stageFloor.position.y = -0.8;
  stageFloor.receiveShadow = true;
  scene.add(stageFloor);

  const stageRing = new THREE.Mesh(
    new THREE.RingGeometry(1.56, 1.62, 64),
    new THREE.MeshBasicMaterial({
      color: 0x0066ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.75,
    })
  );
  stageRing.rotation.x = -Math.PI / 2;
  stageRing.position.y = -0.795;
  scene.add(stageRing);
  let loadedModel = null;
  let pouchNode = null;
  let cordNode = null;
  let floorY = -0.8;
  let modelRadius = 1.4;
  const pouchWorldOrigin = new THREE.Vector3(0, 0.35, 0);
  const pouchRestPos = new THREE.Vector3();
  const cordRestPos = new THREE.Vector3();
  const cordRestScale = new THREE.Vector3(1, 1, 1);
  const cordAnchorLocal = new THREE.Vector3();
  const cordMaterialStates = [];
  const slingHighlightColor = new THREE.Color(0x3b82f6);
  const PULLBACK_ANGLE_RAD = (55 * Math.PI) / 180;
  const LAUNCH_ANGLE_RAD = PULLBACK_ANGLE_RAD;
  const PULLBACK_DISTANCE_LOCAL = 2.4;
  const PULLBACK_DURATION = 0.55;
  const RELEASE_DURATION = 0.14;
  const FLIGHT_DURATION = 1.55;
  const RESET_PAUSE = 0.25;
  let travelDistance = parseFloat(distanceSlider?.value || '3.6');
  let animationSpeed = parseFloat(speedSlider?.value || '1');
  let animState = 'idle';
  let stateElapsed = 0;
  let hasUserInteracted = false;

  controls.addEventListener('start', () => {
    hasUserInteracted = true;
  });

  function fitCameraToModel() {
    const combinedBox = new THREE.Box3();
    if (loadedModel) {
      combinedBox.expandByObject(loadedModel);
    }
    for (const pt of pathCurve.getPoints(24)) {
      combinedBox.expandByPoint(pt);
    }
    const center = combinedBox.getCenter(new THREE.Vector3());
    const sphere = combinedBox.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, modelRadius);

    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const halfFovV = fovRad / 2;
    const halfFovH = Math.atan(Math.tan(halfFovV) * (camera.aspect || 1));
    const fitHeightDist = radius / Math.sin(halfFovV);
    const fitWidthDist = radius / Math.sin(halfFovH);
    const fitDistance = Math.max(fitHeightDist, fitWidthDist) * 1.12;

    const viewDir = new THREE.Vector3(0.25, 0.32, 0.91).normalize();
    camera.position.copy(center).add(viewDir.multiplyScalar(fitDistance));
    controls.target.copy(center);
    controls.minDistance = modelRadius * 0.9;
    controls.maxDistance = radius * 4.5;
    controls.update();
  }
  function createEffectCurve(origin, distance) {
    const start = origin.clone();
    const end = new THREE.Vector3(origin.x + distance, floorY + 0.1, origin.z);
    const controlX = origin.x + distance * 0.5;
    const controlY = origin.y + Math.tan(LAUNCH_ANGLE_RAD) * distance * 0.5;
    const control = new THREE.Vector3(controlX, controlY, origin.z);
    return new THREE.QuadraticBezierCurve3(start, control, end);
  }  let pathCurve = createEffectCurve(pouchWorldOrigin, travelDistance);
  const pathLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pathCurve.getPoints(72)),
    new THREE.LineBasicMaterial({
      color: 0x0066ff,
      transparent: true,
      opacity: 0.65,
    })
  );
  scene.add(pathLine);

  const landingMarker = new THREE.Mesh(
    new THREE.RingGeometry(0.18, 0.3, 48),
    new THREE.MeshBasicMaterial({ color: 0xff173d, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
  );
  landingMarker.rotation.x = -Math.PI / 2;
  scene.add(landingMarker);
  const orbGroup = new THREE.Group();
  const orbCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.1, 24, 24),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  const orbInnerGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 24, 24),
    new THREE.MeshBasicMaterial({
      color: 0xff173d,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const orbOuterGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 24, 24),
    new THREE.MeshBasicMaterial({
      color: 0x0066ff,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const orbLight = new THREE.PointLight(0xff3355, 2.8, 5.0);
  orbGroup.add(orbCore, orbInnerGlow, orbOuterGlow, orbLight);
  orbGroup.position.copy(pouchWorldOrigin);
  scene.add(orbGroup);

  function updatePathGeometry() {
    pathCurve = createEffectCurve(pouchWorldOrigin, travelDistance);
    pathLine.geometry.dispose();
    pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pathCurve.getPoints(72));
    const landingPoint = pathCurve.getPointAt(1);
    landingMarker.position.set(landingPoint.x, floorY + 0.015, landingPoint.z);
    if (animState === 'landed') orbGroup.position.copy(landingPoint);
  }

  function syncOutputs() {
    if (distanceValueEl) distanceValueEl.textContent = `${travelDistance.toFixed(1)} units`;
    if (speedValueEl) speedValueEl.textContent = `${animationSpeed.toFixed(1)}×`;
  }

  function startVisualAnimation() {
    if (animState !== 'idle') return;
    animState = 'pullback';
    stateElapsed = 0;
    orbGroup.position.copy(pouchWorldOrigin);
  }

  function applySlingPullback(amount) {
    const pullBackX = -Math.cos(PULLBACK_ANGLE_RAD) * PULLBACK_DISTANCE_LOCAL * amount;
    const pullDownLocalY = Math.sin(PULLBACK_ANGLE_RAD) * PULLBACK_DISTANCE_LOCAL * amount;
    if (pouchNode) {
      pouchNode.position.set(pouchRestPos.x + pullBackX, pouchRestPos.y + pullDownLocalY, pouchRestPos.z);
      pouchNode.getWorldPosition(orbGroup.position);
    }
    if (cordNode) {
      const sx = cordRestScale.x + amount * 0.55;
      const sy = cordRestScale.y + amount * 1.15;
      cordNode.scale.set(sx, sy, cordRestScale.z);
      cordNode.position.set(
        cordRestPos.x - cordAnchorLocal.x * (sx - cordRestScale.x),
        cordRestPos.y - cordAnchorLocal.y * (sy - cordRestScale.y),
        cordRestPos.z
      );
    }
    for (const state of cordMaterialStates) {
      state.material.emissive.copy(state.color).lerp(slingHighlightColor, amount * 0.8);
      state.material.emissiveIntensity = state.intensity + amount * 0.7;
    }
  }

  function resetSlingPose() {
    if (pouchNode) pouchNode.position.copy(pouchRestPos);
    if (cordNode) {
      cordNode.position.copy(cordRestPos);
      cordNode.scale.copy(cordRestScale);
    }
    for (const state of cordMaterialStates) {
      state.material.emissive.copy(state.color);
      state.material.emissiveIntensity = state.intensity;
    }
  }
  function renderBlenderPartSnapshots(sourceModel) {
    const partBindings = [
      { nodeName: 'wood_frame', imgId: 'part-img-wood', viewDir: new THREE.Vector3(0.55, 0.42, 0.72), bg: 0x000000 },
      { nodeName: 'Sling_cord', imgId: 'part-img-cord', viewDir: new THREE.Vector3(0.45, 0.35, 0.82), bg: 0x000000 },
      { nodeName: 'Pouch', imgId: 'part-img-pouch', viewDir: new THREE.Vector3(0.65, 0.38, 0.66), bg: 0xffffff },
    ];

    const snapWidth = 560;
    const snapHeight = 420;
    const snapRenderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    });
    snapRenderer.setSize(snapWidth, snapHeight);
    snapRenderer.outputColorSpace = THREE.SRGBColorSpace;
    snapRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    snapRenderer.toneMappingExposure = 1.3;

    const snapScene = new THREE.Scene();
    snapScene.background = new THREE.Color(0x000000);
    snapScene.add(new THREE.HemisphereLight(0xffffff, 0x475569, 1.8));

    const snapKey = new THREE.DirectionalLight(0xfff6e5, 2.6);
    snapKey.position.set(4, 6, 5);
    snapScene.add(snapKey);

    const snapRim = new THREE.DirectionalLight(0x3b82f6, 1.4);
    snapRim.position.set(-4, 3, -4);
    snapScene.add(snapRim);

    const snapModel = sourceModel.clone(true);
    snapScene.add(snapModel);

    const snapCamera = new THREE.PerspectiveCamera(34, snapWidth / snapHeight, 0.05, 100);
    const namedParts = ['wood_frame', 'Sling_cord', 'Pouch'];

    for (const part of partBindings) {
      const imgEl = document.getElementById(part.imgId);
      if (!imgEl) continue;

      for (const name of namedParts) {
        const node = snapModel.getObjectByName(name);
        if (node) {
          node.visible = name === part.nodeName;
        }
      }

      const targetNode = snapModel.getObjectByName(part.nodeName);
      if (!targetNode) continue;

      snapScene.background = new THREE.Color(part.bg);
      snapModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(targetNode);
      const center = box.getCenter(new THREE.Vector3());
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(sphere.radius, 0.15);

      const fovRad = THREE.MathUtils.degToRad(snapCamera.fov);
      const halfFovV = fovRad / 2;
      const halfFovH = Math.atan(Math.tan(halfFovV) * snapCamera.aspect);
      const fitDist = Math.max(radius / Math.sin(halfFovV), radius / Math.sin(halfFovH)) * 1.28;

      const dir = part.viewDir.clone().normalize();
      snapCamera.position.copy(center).add(dir.multiplyScalar(fitDist));
      snapCamera.lookAt(center);

      snapRenderer.render(snapScene, snapCamera);
      imgEl.src = snapRenderer.domElement.toDataURL('image/png');
    }

    snapRenderer.dispose();
    snapRenderer.forceContextLoss();
  }
  const loader = new GLTFLoader();
  loader.load(
    './physics.glb',
    (gltf) => {
      const model = gltf.scene;
      model.rotation.x = Math.PI;
      model.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const scale = 2.1 / maxDim;
      model.scale.setScalar(scale);
      model.updateMatrixWorld(true);

      const scaledBox = new THREE.Box3().setFromObject(model);
      const center = scaledBox.getCenter(new THREE.Vector3());
      model.position.sub(center);
      model.updateMatrixWorld(true);

      const finalBox = new THREE.Box3().setFromObject(model);
      const boundingSphere = finalBox.getBoundingSphere(new THREE.Sphere());
      modelRadius = boundingSphere.radius || 1.4;
      floorY = finalBox.min.y - 0.02;

      stageFloor.position.y = floorY;
      stageRing.position.y = floorY + 0.005;

      model.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });

      loadedModel = model;
      pouchNode = model.getObjectByName('Pouch') || null;
      cordNode = model.getObjectByName('Sling_cord') || null;

      if (pouchNode) {
        pouchRestPos.copy(pouchNode.position);
        pouchNode.getWorldPosition(pouchWorldOrigin);
      }
      if (cordNode) {
        cordRestPos.copy(cordNode.position);
        cordRestScale.copy(cordNode.scale);
        const cordBox = new THREE.Box3().setFromObject(cordNode);
        const worldAnchor = new THREE.Vector3(cordBox.max.x, cordBox.min.y, cordBox.getCenter(new THREE.Vector3()).z);
        cordNode.worldToLocal(worldAnchor);
        cordAnchorLocal.copy(worldAnchor);
        cordNode.traverse((child) => {
          if (!child.isMesh) return;
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          for (const material of materials) {
            if (material?.emissive) cordMaterialStates.push({ material, color: material.emissive.clone(), intensity: material.emissiveIntensity });
          }
        });
      }      renderBlenderPartSnapshots(model);
      scene.add(model);
      updatePathGeometry();
      fitCameraToModel();
      orbGroup.position.copy(pouchWorldOrigin);

      if (statusEl) {
        statusEl.hidden = true;
      }
    },
    undefined,
    () => {
      if (statusEl) {
        statusEl.textContent = 'Unable to load physics.glb. Ensure the local server is running.';
        statusEl.classList.add('is-error');
      }
    }
  );
  const pointerDownPos = new THREE.Vector2();
  let pointerIsDown = false;

  renderer.domElement.addEventListener('pointerdown', (event) => {
    pointerIsDown = true;
    pointerDownPos.set(event.clientX, event.clientY);
  });

  renderer.domElement.addEventListener('pointerup', (event) => {
    if (!pointerIsDown) return;
    pointerIsDown = false;
    if (Math.hypot(event.clientX - pointerDownPos.x, event.clientY - pointerDownPos.y) > 6) return;
    startVisualAnimation();
  });  distanceSlider?.addEventListener('input', (e) => {
    travelDistance = parseFloat(e.target.value);
    updatePathGeometry();
    syncOutputs();
  });

  speedSlider?.addEventListener('input', (e) => {
    animationSpeed = parseFloat(e.target.value);
    syncOutputs();
  });

  replayBtn?.addEventListener('click', () => {
    startVisualAnimation();
  });
  syncOutputs();
  const resizeViewer = () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    if (loadedModel && !hasUserInteracted) {
      fitCameraToModel();
    }
  };

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resizeViewer).observe(container);
  }
  window.addEventListener('resize', resizeViewer);

  const clock = new THREE.Clock();

  function animate() {
    requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.05);

    if (animState === 'pullback') {
      stateElapsed += delta * animationSpeed;
      const t = Math.min(stateElapsed / PULLBACK_DURATION, 1);
      applySlingPullback(1 - Math.pow(1 - t, 3));
      if (t >= 1) { animState = 'release'; stateElapsed = 0; }
    } else if (animState === 'release') {
      stateElapsed += delta * animationSpeed;
      const t = Math.min(stateElapsed / RELEASE_DURATION, 1);
      applySlingPullback(1 - t);
      if (t >= 1) {
        resetSlingPose();
        animState = 'flight';
        stateElapsed = 0;
        orbGroup.position.copy(pouchWorldOrigin);
      }
    } else if (animState === 'flight') {
      stateElapsed += delta * animationSpeed;
      const t = Math.min(stateElapsed / FLIGHT_DURATION, 1);
      orbGroup.position.copy(pathCurve.getPointAt(1 - Math.pow(1 - t, 3)));
      if (t >= 1) {
        animState = 'reset';
        stateElapsed = 0;
        orbGroup.position.copy(pathCurve.getPointAt(1));
      }
    } else if (animState === 'reset') {
      stateElapsed += delta * animationSpeed;
      if (stateElapsed >= RESET_PAUSE) {
        orbGroup.position.copy(pouchWorldOrigin);
        animState = 'idle';
        stateElapsed = 0;
      }
    } else {
      orbGroup.position.copy(pouchWorldOrigin);
    }
    const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.12;
    orbInnerGlow.scale.setScalar(pulse);
    orbOuterGlow.scale.setScalar(1 + (pulse - 1) * 1.4);

    controls.update();
    renderer.render(scene, camera);
  }

  animate();
}
