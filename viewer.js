import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const container = document.getElementById('viewer-canvas-container');
const statusEl = document.getElementById('viewer-status');
const distanceSlider = document.getElementById('distance-slider');
const distanceValueEl = document.getElementById('distance-value');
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

  // High-contrast studio lighting so the wooden model stands out clearly from the black stage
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

  // Grounded pedestal disc so the catapult looks like it is sitting on a surface
  const stageFloor = new THREE.Mesh(
    new THREE.CircleGeometry(1.6, 64),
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

  // Model references for click-to-pullback and launch animation
  let loadedModel = null;
  let pouchNode = null;
  let cordNode = null;
  let floorY = -0.8;
  let modelRadius = 1.4;
  const pouchRestPos = new THREE.Vector3();
  const cordRestPos = new THREE.Vector3();
  const cordRestScale = new THREE.Vector3(1, 1, 1);
  const cordAnchorLocal = new THREE.Vector3(-1.26, 1.15, 0);
  const pouchWorldOrigin = new THREE.Vector3(0, 0.35, 0);

  const PULL_ANGLE_RAD = (55 * Math.PI) / 180;
  const PULLBACK_DISTANCE_LOCAL = 2.4;
  const PULLBACK_DURATION = 0.58;
  const SNAP_DURATION = 0.12;
  const FLIGHT_DURATION = 1.45;

  let travelDistance = parseFloat(distanceSlider?.value || '3.6');
  let animState = 'idle'; // 'idle' | 'pullback' | 'snap' | 'flight'
  let stateElapsed = 0;
  let hasUserInteracted = false;

  controls.addEventListener('start', () => {
    hasUserInteracted = true;
  });

  function fitCameraToModel() {
    // Frame both the model and the projectile landing zone inside the black square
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

  // Compute true parabolic launch path starting from the pouch and landing at floorY
  function createLaunchCurve(origin, distance) {
    const start = origin.clone();
    const end = new THREE.Vector3(origin.x + distance, floorY + 0.08, origin.z - 0.08);
    const peakHeight = origin.y + Math.sin(PULL_ANGLE_RAD) * distance * 0.44 + 0.55;
    const controlY = 2 * peakHeight - 0.5 * (start.y + end.y);
    const control = new THREE.Vector3(
      origin.x + distance * 0.48,
      controlY,
      (start.z + end.z) * 0.5
    );

    return new THREE.QuadraticBezierCurve3(start, control, end);
  }

  let pathCurve = createLaunchCurve(pouchWorldOrigin, travelDistance);

  const pathLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pathCurve.getPoints(72)),
    new THREE.LineBasicMaterial({
      color: 0x0066ff,
      transparent: true,
      opacity: 0.65,
    })
  );
  scene.add(pathLine);

  // Landing target ring so the user can see exactly where the projectile lands
  const landingMarker = new THREE.Mesh(
    new THREE.RingGeometry(0.14, 0.22, 32),
    new THREE.MeshBasicMaterial({
      color: 0xff173d,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    })
  );
  landingMarker.rotation.x = -Math.PI / 2;
  scene.add(landingMarker);

  // Stylized, non-physical glowing projectile orb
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
    pathCurve = createLaunchCurve(pouchWorldOrigin, travelDistance);
    pathLine.geometry.dispose();
    pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pathCurve.getPoints(72));
    const endPoint = pathCurve.getPointAt(1);
    landingMarker.position.set(endPoint.x, floorY + 0.01, endPoint.z);
  }

  function syncOutputs() {
    if (distanceValueEl) {
      distanceValueEl.textContent = `${travelDistance.toFixed(1)} units`;
    }
  }

  function startShotAnimation() {
    animState = 'pullback';
    stateElapsed = 0;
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

  // Load Blender GLB model, flip right-side up, and center at (0, 0, 0)
  const loader = new GLTFLoader();
  loader.load(
    './physics.glb',
    (gltf) => {
      const model = gltf.scene;
      // Flip 180 deg around X so the slingshot sits right-side up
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
      }

      renderBlenderPartSnapshots(model);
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

  // Click/tap on model (without triggering on orbit drags) fires the 55-deg pullback & shot
  const raycaster = new THREE.Raycaster();
  const pointerDownPos = new THREE.Vector2();
  let pointerIsDown = false;

  renderer.domElement.addEventListener('pointerdown', (e) => {
    pointerIsDown = true;
    pointerDownPos.set(e.clientX, e.clientY);
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!pointerIsDown) return;
    pointerIsDown = false;
    const dx = e.clientX - pointerDownPos.x;
    const dy = e.clientY - pointerDownPos.y;
    if (Math.hypot(dx, dy) > 6) return; // Ignore orbit drags

    if (loadedModel) {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(loadedModel, true);
      if (hits.length > 0) {
        startShotAnimation();
      }
    }
  });

  distanceSlider?.addEventListener('input', (e) => {
    travelDistance = parseFloat(e.target.value);
    updatePathGeometry();
    syncOutputs();
  });

  replayBtn?.addEventListener('click', () => {
    startShotAnimation();
  });

  syncOutputs();

  // Responsive resize handling for the black square stage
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

  function applyPullbackPose(amount) {
    // Pull pouch back & down at 55 degrees while pinning the sling cord's fork anchor so it stretches in place
    const pullBackX = -Math.cos(PULL_ANGLE_RAD) * PULLBACK_DISTANCE_LOCAL * amount;
    const pullDownLocalY = Math.sin(PULL_ANGLE_RAD) * PULLBACK_DISTANCE_LOCAL * amount;

    if (pouchNode) {
      pouchNode.position.set(
        pouchRestPos.x + pullBackX,
        pouchRestPos.y + pullDownLocalY,
        pouchRestPos.z
      );
      pouchNode.getWorldPosition(orbGroup.position);
    }
    if (cordNode) {
      const sx = cordRestScale.x + amount * 0.55;
      const sy = cordRestScale.y + amount * 1.15;
      cordNode.scale.set(sx, sy, cordRestScale.z);
      // Compensate position so the fork attachment stays pinned while the cord stretches
      cordNode.position.set(
        cordRestPos.x - cordAnchorLocal.x * (sx - cordRestScale.x),
        cordRestPos.y - cordAnchorLocal.y * (sy - cordRestScale.y),
        cordRestPos.z
      );
    }
  }

  function resetRestPose() {
    if (pouchNode) {
      pouchNode.position.copy(pouchRestPos);
    }
    if (cordNode) {
      cordNode.position.copy(cordRestPos);
      cordNode.scale.copy(cordRestScale);
    }
  }

  const clock = new THREE.Clock();

  function animate() {
    requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.05);

    if (animState === 'pullback') {
      stateElapsed += delta;
      const t = Math.min(stateElapsed / PULLBACK_DURATION, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      applyPullbackPose(eased);

      if (t >= 1) {
        animState = 'snap';
        stateElapsed = 0;
      }
    } else if (animState === 'snap') {
      stateElapsed += delta;
      const t = Math.min(stateElapsed / SNAP_DURATION, 1);
      applyPullbackPose(1 - t);

      if (t >= 1) {
        resetRestPose();
        animState = 'flight';
        stateElapsed = 0;
      }
    } else if (animState === 'flight') {
      stateElapsed += delta;
      const t = Math.min(stateElapsed / FLIGHT_DURATION, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      orbGroup.position.copy(pathCurve.getPointAt(eased));

      if (t >= 1) {
        animState = 'idle';
        stateElapsed = 0;
        orbGroup.position.copy(pouchWorldOrigin);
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
