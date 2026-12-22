import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
let token = '', slots = [], floor = 'B1', worldView;

function toast(message, error = false) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.style.borderLeftColor = error ? '#e95d55' : '#36c98a';
  el.textContent = message;
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(path, body, method = body ? 'POST' : 'GET') {
  const form = body instanceof FormData;
  const response = await fetch('/api/' + path, {
    method,
    headers: { 'x-token': token, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (!response.ok) {
    const detail = typeof data.detail === 'string' ? data.detail :
      Array.isArray(data.detail) ? data.detail.map(item => item.msg || JSON.stringify(item)).join('; ') :
      raw || `Request failed (${response.status})`;
    throw new Error(detail);
  }
  return data;
}

$('#loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    token = (await api('login', { password: $('#password').value })).token;
    $('#loginScreen').hidden = true;
    $('#app').hidden = false;
    worldView = createWorld();
    await refresh();
  } catch (error) { toast(error.message, true); }
});

$('#forgotPassword').addEventListener('click', () => {
  $('#resetBox').hidden = false;
  $('#resetSecret').focus();
});
$('#resetCancel').addEventListener('click', () => {
  $('#resetBox').hidden = true;
  $('#resetSecret').value = '';
  $('#newPassword').value = '';
});
$('#resetSubmit').addEventListener('click', async () => {
  if (!$('#resetSecret').value || !$('#newPassword').value) return toast('Enter the reset secret and new password', true);
  try {
    const response = await fetch('/api/password/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reset_secret: $('#resetSecret').value, new_password: $('#newPassword').value }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Password reset failed');
    $('#resetBox').hidden = true;
    $('#resetSecret').value = '';
    $('#newPassword').value = '';
    toast('Password reset. Sign in with the new password.');
  } catch (error) { toast(error.message, true); }
});

const pageTitles = {
  overview:'Overview',live3d:'Live 3D Parking',entry:'Vehicle Entry',exit:'Vehicle Exit',
  aidetection:'AI Vehicle Detection',cctv:'CCTV Monitoring',parking:'Parking Management',
  zones:'Mall Zones',ev:'EV Charging',reservations:'Reservations',revenue:'Revenue and Billing',
  analytics:'Analytics and Reports',history:'Vehicle History',notifications:'Notifications',settings:'Admin Settings'
};
$$('.nav button').forEach((button) => button.addEventListener('click', () => {
  $$('.nav button').forEach((b) => b.classList.toggle('active', b === button));
  $$('.page').forEach((page) => page.classList.toggle('active', page.id === button.dataset.page));
  $('#pageTitle').textContent = pageTitles[button.dataset.page];
  if (button.dataset.page === 'live3d') setTimeout(() => worldView?.resize(), 50);
}));

function box(parent, size, position, material) {
  const object = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  object.position.set(...position);
  object.castShadow = object.receiveShadow = true;
  parent.add(object);
  return object;
}

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createTextLabel(text, color = '#dfe7eb', background = '#20262b') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = color;
  context.font = '700 32px Arial';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
}

function createFloorSlotLabel(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'rgba(16, 20, 23, 0.72)';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ffffff';
  context.font = '700 76px Arial';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 0.39),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false })
  );
  label.rotation.x = -Math.PI / 2;
  return label;
}

function createDetailedCar(slot, demoVariety) {
  const group = new THREE.Group();
  const hash = hashText(slot.id);
  const kinds = ['sedan', 'SUV', 'hatchback'];
  const slotKind = (slot.kind || '').toLowerCase();
  const kind = ['suv', 'hatchback'].includes(slotKind)
    ? (slotKind === 'suv' ? 'SUV' : 'hatchback')
    : slotKind === 'sedan'
      ? 'sedan'
      : kinds[hash % kinds.length];
  const palette = [0x315b88, 0x8b3030, 0xc9cbd0, 0x2f5d50, 0x25282d, 0xb0a16b, 0x4d4f78];
  const colorIndex = demoVariety ? ((hash + 1) % palette.length) : hash % palette.length;
  const dimensions = kind === 'SUV'
    ? { length: 4.15, width: 1.86, body: 0.68, cabin: 0.72 }
    : kind === 'hatchback'
      ? { length: 3.55, width: 1.7, body: 0.61, cabin: 0.62 }
      : { length: 4.45, width: 1.82, body: 0.62, cabin: 0.64 };
  const paint = new THREE.MeshStandardMaterial({ color: palette[colorIndex], metalness: 0.72, roughness: 0.22 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x111318, metalness: 0.18, roughness: 0.3 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x79a3b8, metalness: 0.1, roughness: 0.08, transmission: 0.2, transparent: true, opacity: 0.82 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(dimensions.width, dimensions.body, dimensions.length), paint);
  body.position.y = 0.57;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(dimensions.width * 0.94, 0.18, dimensions.length * 0.23), paint);
  hood.position.set(0, 0.93, dimensions.length * 0.33);
  hood.rotation.x = kind === 'SUV' ? -0.05 : -0.09;
  group.add(hood);
  const cabinLength = dimensions.length * (kind === 'sedan' ? 0.47 : 0.56);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(dimensions.width * 0.82, dimensions.cabin, cabinLength), glass);
  cabin.position.set(0, 1.18, kind === 'SUV' ? -0.05 : -0.12);
  cabin.castShadow = true;
  group.add(cabin);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(dimensions.width * 0.74, 0.08, cabinLength * 0.88), paint);
  roof.position.set(0, 1.58, cabin.position.z);
  group.add(roof);

  const wheelPositions = [
    [-dimensions.width * 0.54, 0.38, dimensions.length * 0.31],
    [dimensions.width * 0.54, 0.38, dimensions.length * 0.31],
    [-dimensions.width * 0.54, 0.38, -dimensions.length * 0.31],
    [dimensions.width * 0.54, 0.38, -dimensions.length * 0.31],
  ];
  for (const position of wheelPositions) {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 18), dark);
    tire.rotation.z = Math.PI / 2;
    tire.position.set(...position);
    tire.castShadow = true;
    group.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.225, 12),
      new THREE.MeshStandardMaterial({ color: 0xb9bdc2, metalness: 0.85, roughness: 0.18 }));
    rim.rotation.z = Math.PI / 2;
    rim.position.set(position[0], position[1], position[2]);
    group.add(rim);
  }
  const lightMaterial = new THREE.MeshStandardMaterial({ color: 0xf5f1cf, emissive: 0xfff0b3, emissiveIntensity: 4 });
  [-0.58, 0.58].forEach(x => {
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.05), lightMaterial);
    light.position.set(x * dimensions.width * 0.68, 0.67, dimensions.length * 0.505);
    group.add(light);
  });
  group.userData.slot = slot;
  group.traverse(object => { if (object.isMesh) object.userData.slot = slot; });
  return group;
}

function createWorld() {
  const container = $('#world');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x20252a);
  scene.fog = new THREE.Fog(0x20252a, 42, 92);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 150);
  camera.position.set(0, 18, 30);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  container.prepend(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.5, 0);
  controls.enableDamping = true;
  controls.minDistance = 28;
  controls.maxDistance = 82;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.38;

  function resetView() {
    camera.position.set(0, 32, 39);
    controls.target.set(0, 0.4, 0);
    camera.lookAt(controls.target);
    controls.update();
  }
  function topView() {
    camera.position.set(0, 58, 0.01);
    controls.target.set(0, 0.4, 0);
    camera.lookAt(controls.target);
    controls.update();
  }
  resetView();
  $('#resetView')?.addEventListener('click', resetView);
  $('#topView')?.addEventListener('click', topView);

  scene.add(new THREE.HemisphereLight(0xf3f7ff, 0x666a6d, 2.4));
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const key = new THREE.DirectionalLight(0xf8fbff, 2.1);
  key.position.set(12, 27, 16);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -32; key.shadow.camera.right = 32;
  key.shadow.camera.top = 24; key.shadow.camera.bottom = -24;
  scene.add(key);
  [-18, 0, 18].forEach(x => {
    [-10, 10].forEach(z => {
      const light = new THREE.PointLight(0xeaf5ff, 18, 30, 1.8);
      light.position.set(x, 5.7, z);
      scene.add(light);
    });
  });

  const concrete = new THREE.MeshStandardMaterial({ color: 0x696d70, roughness: 0.82, metalness: 0.03 });
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x34383b, roughness: 0.72, metalness: 0.08 });
  const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x999c9d, roughness: 0.68 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x25292d, metalness: 0.72, roughness: 0.28 });

  box(scene, [52, 0.38, 34], [0, -0.19, 0], concrete);
  box(scene, [52, 0.22, 34], [0, 0.02, 0], asphalt);
  box(scene, [52, 6, 0.55], [0, 3, -17], wallMaterial);
  box(scene, [52, 6, 0.55], [0, 3, 17], wallMaterial);
  box(scene, [0.55, 6, 34], [-26, 3, 0], wallMaterial);
  box(scene, [0.55, 6, 34], [26, 3, 0], wallMaterial);
  // Perimeter ceiling panels leave the central orbit view open, while still enclosing the facility.
  box(scene, [5, 0.28, 24], [-23.5, 6.1, 0], new THREE.MeshStandardMaterial({ color: 0x45494c, roughness: 0.84 }));
  box(scene, [5, 0.28, 24], [23.5, 6.1, 0], new THREE.MeshStandardMaterial({ color: 0x45494c, roughness: 0.84 }));

  [-24, -12, 12, 24].forEach(x => [-15, 15].forEach(z => {
    box(scene, [1.15, 6, 1.15], [x, 3, z], new THREE.MeshStandardMaterial({ color: 0xb3b5b5, roughness: 0.58 }));
    box(scene, [1.18, 0.24, 1.18], [x, 1.1, z], new THREE.MeshStandardMaterial({ color: 0xe0a21b, roughness: 0.5 }));
  }));
  [-10, 0, 10].forEach(z => box(scene, [38, 0.025, 0.12], [0, 0.035, z], new THREE.MeshBasicMaterial({ color: 0xe5c64d })));

  const exitSign = createTextLabel('EXIT  →', '#ffffff', '#16784d');
  exitSign.position.set(22, 3.4, -16.62);
  exitSign.scale.set(5, 1.25, 1);
  scene.add(exitSign);
  box(scene, [52, 0.08, 2.1], [0, 0.04, -15.55], new THREE.MeshStandardMaterial({ color: 0xadb0ae, roughness: 0.7 }));
  box(scene, [0.55, 1.8, 0.55], [-23.5, 1, -10], darkMetal);
  box(scene, [5, 0.18, 0.3], [-21, 0.85, -10], new THREE.MeshStandardMaterial({ color: 0xe95d55, roughness: 0.35 }));
  box(scene, [0.55, 1.8, 0.55], [23.5, 1, 10], darkMetal);
  box(scene, [5, 0.18, 0.3], [21, 0.85, 10], new THREE.MeshStandardMaterial({ color: 0x36c98a, roughness: 0.35 }));
  [-20, -12, 12, 20].forEach(x => box(scene, [0.9, 2, 0.7], [x, 1, -15.25], new THREE.MeshStandardMaterial({ color: 0x2f8f70, metalness: 0.35, roughness: 0.28 })));

  const bayGroup = new THREE.Group();
  scene.add(bayGroup);
  const statusColors = { available: 0x36c98a, occupied: 0xe95d55, reserved: 0xdfb84c, disabled: 0x777777 };
  let selectedSlotId = null;
  const floorLabels = [];

  function clearSelection() {
    selectedSlotId = null;
    $('#slotDetail').textContent = 'Select a bay in the 3D environment.';
  }

  function draw() {
    floorLabels.forEach(label => scene.remove(label));
    floorLabels.length = 0;
    bayGroup.traverse(object => {
      if (object.geometry) object.geometry.dispose();
      if (object.material && !Array.isArray(object.material)) object.material.dispose();
    });
    bayGroup.clear();
    const floorSlots = slots.filter(slot => slot.floor === floor);
    floorSlots.forEach((slot, index) => {
      const row = index < 25 ? -7.1 : 7.1;
      const col = index % 25;
      const x = -24 + col * 1.96;
      const statusColor = statusColors[slot.status] || statusColors.disabled;
      const tint = new THREE.MeshStandardMaterial({
        color: statusColor,
        transparent: true,
        opacity: slot.status === 'disabled' ? 0.16 : 0.12,
        roughness: 0.8
      });
      const bayFloor = box(bayGroup, [1.72, 0.035, 4.4], [x, 0.055, row], tint);
      bayFloor.userData.slot = slot;

      const white = new THREE.MeshBasicMaterial({ color: 0xf4f6f5 });
      box(bayGroup, [0.055, 0.05, 4.35], [x - 0.86, 0.09, row], white).userData.slot = slot;
      box(bayGroup, [0.055, 0.05, 4.35], [x + 0.86, 0.09, row], white).userData.slot = slot;
      box(bayGroup, [1.72, 0.05, 0.055], [x, 0.09, row - 2.18], white).userData.slot = slot;
      box(bayGroup, [1.72, 0.05, 0.055], [x, 0.09, row + 2.18], white).userData.slot = slot;
      const points = [
        new THREE.Vector3(x - 0.86, 0.11, row - 2.18),
        new THREE.Vector3(x + 0.86, 0.11, row - 2.18),
        new THREE.Vector3(x + 0.86, 0.11, row + 2.18),
        new THREE.Vector3(x - 0.86, 0.11, row + 2.18),
      ];
      const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color: selectedSlotId === slot.id ? 0xffffff : statusColor }));
      outline.userData.slot = slot;
      bayGroup.add(outline);
      const numberLabel = createFloorSlotLabel(slot.id);
      numberLabel.position.set(x, 0.115, row + (row < 0 ? -1.62 : 1.62));
      numberLabel.userData.slot = slot;
      bayGroup.add(numberLabel);

      if (slot.status === 'occupied') {
        const kind = (slot.kind || 'car').toLowerCase();
        if (kind === 'motorcycle') {
          const bike = new THREE.Group();
          [-0.52, 0.52].forEach(z => {
            const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 8, 16), darkMetal);
            wheel.rotation.y = Math.PI / 2;
            wheel.position.set(0, 0.32, z);
            bike.add(wheel);
          });
          const frame = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.38, 1.25),
            new THREE.MeshStandardMaterial({ color: 0x2f5d50, metalness: 0.45, roughness: 0.28 }));
          frame.position.set(0, 0.58, 0);
          bike.add(frame);
          bike.traverse(object => { if (object.isMesh) object.userData.slot = slot; });
          bike.position.set(x, 0, row);
          bike.scale.setScalar(0.78);
          bayGroup.add(bike);
        } else if (kind === 'bus' || kind === 'truck') {
          const bus = new THREE.Group();
          const busBody = new THREE.Mesh(new THREE.BoxGeometry(1.58, 1.3, 3.7),
            new THREE.MeshStandardMaterial({ color: 0x315b88, metalness: 0.45, roughness: 0.28 }));
          busBody.position.set(0, 0.75, 0);
          bus.add(busBody);
          const windows = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.55, 3.55),
            new THREE.MeshPhysicalMaterial({ color: 0x78a9bf, transparent: true, opacity: 0.8, roughness: 0.1 }));
          windows.position.set(0, 1.03, 0);
          bus.add(windows);
          bus.traverse(object => { if (object.isMesh) object.userData.slot = slot; });
          bus.position.set(x, 0, row);
          bayGroup.add(bus);
        } else {
          bayGroup.add(createDetailedCar(slot, $('#demoVehicleVariety').checked));
          const vehicleGroup = bayGroup.children[bayGroup.children.length - 1];
          vehicleGroup.position.set(x, 0, row);
          vehicleGroup.scale.setScalar(0.78);
        }
      }
    });
  }

  function raycast(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(bayGroup.children, true).find(item => item.object.userData.slot);
    if (hit) {
      selectedSlotId = hit.object.userData.slot.id;
      draw();
      selectSlot(hit.object.userData.slot);
    }
  }
  renderer.domElement.addEventListener('pointerup', raycast);

  function resize() {
    if (!container.clientWidth || !container.clientHeight) return;
    renderer.setSize(container.clientWidth, container.clientHeight);
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();
  function animate() {
    controls.update();
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -24, 24);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, -45, 45);
    camera.position.y = THREE.MathUtils.clamp(camera.position.y, 3.2, 58);
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }
  animate();
  $('#worldLoading').style.display = 'none';
  return { draw, resize, clearSelection, resetView, topView };
}

function createWorldLegacy() {
  const container = $('#world');
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x17191b, 0.012);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 160);
  camera.position.set(0, 31, 39);
  const renderer = new THREE.WebGLRenderer({ antialias:true, alpha:true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  container.prepend(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 20;
  controls.maxDistance = 65;
  controls.maxPolarAngle = 1.48;

  scene.add(new THREE.HemisphereLight(0xeaf2ff,0x303030,1.15));
  const key = new THREE.DirectionalLight(0xffffff,2.1);
  key.position.set(12,30,16); key.castShadow=true; key.shadow.mapSize.set(2048,2048);
  key.shadow.camera.left=-32;key.shadow.camera.right=32;key.shadow.camera.top=24;key.shadow.camera.bottom=-24;
  scene.add(key);

  const concrete = new THREE.MeshStandardMaterial({color:0x727476,roughness:.78,metalness:.04});
  const wall = new THREE.MeshStandardMaterial({color:0x9a9c9d,roughness:.68});
  const darkMetal = new THREE.MeshStandardMaterial({color:0x25292c,metalness:.72,roughness:.32});
  box(scene,[52,.38,34],[0,-.19,0],concrete);
  box(scene,[52,6,.55],[0,3,-17],wall); box(scene,[52,6,.55],[0,3,17],wall);
  // An open viewing cutout is used above the facility so orbit-camera demonstrations are not occluded.

  const pillarMat = new THREE.MeshStandardMaterial({color:0xb3b5b5,roughness:.55});
  [-20,-10,0,10,20].forEach(x => [-14,0,14].forEach(z => box(scene,[1,6,.9],[x,3,z],pillarMat)));

  // LED ceiling strips
  [-10,0,10].forEach(x => {
    const strip = box(scene,[.12,.08,27],[x,5.95,0],new THREE.MeshStandardMaterial({color:0xf4f7ff,emissive:0xddefff,emissiveIntensity:3}));
    strip.castShadow=false;
  });

  // Central driving road markings and directional arrows.
  [-10,0,10].forEach(z => box(scene,[38,.025,.12],[0,.025,z],new THREE.MeshBasicMaterial({color:0xe5c64d})));
  [-14,-6,2,10,18].forEach(x => {
    const arrow = new THREE.Group(); scene.add(arrow);
    box(arrow,[2.8,.03,.22],[x,.03,0],new THREE.MeshBasicMaterial({color:0xf1f1e8}));
    box(arrow,[1.0,.03,.22],[x+1.1,.03,0],new THREE.MeshBasicMaterial({color:0xf1f1e8}));
  });

  // Pedestrian walkway and mall entrance sign.
  box(scene,[52,.08,2.1],[0,.04,-15.55],new THREE.MeshStandardMaterial({color:0xaeb0ad,roughness:.7}));
  box(scene,[7,.12,.25],[0,.1,-14.45],new THREE.MeshStandardMaterial({color:0x56d4a1,emissive:0x56d4a1,emissiveIntensity:.5}));
  box(scene,[8,2,.35],[0,4,-16.55],new THREE.MeshStandardMaterial({color:0x20262b,metalness:.5,roughness:.3}));

  // Entry/exit ramps and barriers.
  box(scene,[5,.18,8],[-23.5,.1,-10],concrete); box(scene,[5,.18,8],[23.5,.1,10],concrete);
  [-23.5,23.5].forEach(x => {
    // Barrier pedestals are rendered below.
  });
  box(scene,[.55,1.8,.55],[-23.5,1,-10],darkMetal);
  box(scene,[5,.18,.3],[-21,.85,-10],new THREE.MeshStandardMaterial({color:0xe95d55,roughness:.35}));
  box(scene,[.55,1.8,.55],[23.5,1,10],darkMetal);
  box(scene,[5,.18,.3],[21,.85,10],new THREE.MeshStandardMaterial({color:0x36c98a,roughness:.35}));

  // EV charging stations.
  [-20,-12,12,20].forEach(x => box(scene,[.9,2,.7],[x,1,-15.25],new THREE.MeshStandardMaterial({color:0x2f8f70,metalness:.35,roughness:.28})));

  const bayGroup = new THREE.Group(); scene.add(bayGroup);
  const statusColors={available:0x36c98a,occupied:0xe95d55,reserved:0xdfb84c,disabled:0x777777};
  let selectedSlotId=null;
  function draw() {
    bayGroup.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
    bayGroup.clear();
    const floorSlots=slots.filter(s=>s.floor===floor);
    floorSlots.forEach((slot,index)=>{
      const row=index<25?-7.2:7.2;
      const col=index%25;
      const x=-23.5+col*1.96;
      const bay=box(bayGroup,[1.72,.045,4.4],[x,.025,row],new THREE.MeshStandardMaterial({
        color:statusColors[slot.status]||0x777777,
        emissive:statusColors[slot.status]||0x777777,
        emissiveIntensity:(slot.id===selectedSlotId?0.75:0.07),roughness:.48
      }));
      bay.userData.slot=slot;
      // Bay boundary markings.
      box(bayGroup,[.055,.04,4.35],[x-.86,.055,row],new THREE.MeshBasicMaterial({color:0xdfe5e7}));
      box(bayGroup,[.055,.04,4.35],[x+.86,.055,row],new THREE.MeshBasicMaterial({color:0xdfe5e7}));
      if(slot.status==='occupied'){
        const kind=slot.kind||'car';
        const length=kind==='bus'?4:kind==='motorcycle'?2.2:3.5;
        const width=kind==='motorcycle'?1.1:kind==='bus'?1.7:1.75;
        const paint=[0x4a5968,0x7d4d45,0x4d6680][index%3];
        const vehicle=box(bayGroup,[width,.55,length],[x,.32,row],new THREE.MeshStandardMaterial({color:paint,metalness:.55,roughness:.26}));
        vehicle.userData.slot=slot;
        const cabin=box(bayGroup,[width*.82,.48,kind==='bus'?1.7:1.45],[x,.78,row-(row>0?.15:-.15)],new THREE.MeshStandardMaterial({color:0x17212a,metalness:.25,roughness:.18}));
        cabin.userData.slot=slot;
      }
      if(slot.category==='EV') box(bayGroup,[.6,1.15,.18],[x-.35,1.0,row-(row>0?1.65:-1.65)],new THREE.MeshStandardMaterial({color:0x31a97d,emissive:0x31a97d,emissiveIntensity:.3}));
    });
  }

  function raycast(event){
    const rect=renderer.domElement.getBoundingClientRect();
    const pointer=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
    const ray=new THREE.Raycaster(); ray.setFromCamera(pointer,camera);
    const hit=ray.intersectObjects(bayGroup.children,true).find(h=>h.object.userData.slot);
    if(hit){selectedSlotId=hit.object.userData.slot.id;draw();selectSlot(hit.object.userData.slot);}
  }
  renderer.domElement.addEventListener('pointerup',raycast);

  function resize(){
    if(!container.clientWidth||!container.clientHeight)return;
    renderer.setSize(container.clientWidth,container.clientHeight);camera.aspect=container.clientWidth/container.clientHeight;camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);resize();
  function animate(){controls.update();renderer.render(scene,camera);requestAnimationFrame(animate);} animate();
  return {draw,resize};
}

async function selectSlot(slot){
  $('#slotDetail').innerHTML=`<div class="detail-id">${slot.id}</div><div class="kv">
    <div><span>Floor</span>${slot.floor}</div><div><span>Status</span>${slot.status}</div>
    <div><span>Zone</span>${slot.zone}</div><div><span>Category</span>${slot.category}</div>
    <div><span>Vehicle</span>${slot.plate||'—'}</div><div><span>Type</span>${slot.kind||'—'}</div>
    <div><span>Entry</span>${slot.entry?new Date(slot.entry*1000).toLocaleString():'—'}</div><div><span>Ticket</span>${slot.ticket||'—'}</div></div>`;
  if(slot.status!=='occupied'){
    const actions=document.createElement('div');actions.className='slot-actions';
    ['available','reserved','disabled'].forEach(status=>{const b=document.createElement('button');b.textContent=status;b.onclick=async()=>{try{await api(`slot/${slot.id}/${status}`,null,'POST');toast(`${slot.id} marked ${status}`);await refresh();}catch(e){toast(e.message,true)}};actions.append(b)});
    $('#slotDetail').append(actions);
  }
}

async function refresh(){
  const [state,analytics]=await Promise.all([api('state'),api('analytics')]);
  slots=state.slots;
  const counts=state.counts;
  const statCards=[
    ['Capacity',analytics.capacity,'3 floors'],['Occupied',analytics.occupancy,'current inside'],
    ['Available',analytics.available,'ready now'],['Occupancy',analytics.occupancy_pct+'%','live'],
    ['Entries today',analytics.entries_today,'database'],['Revenue today','₹'+analytics.revenue_today,'paid/recorded']
  ];
  $('#overviewStats').innerHTML=statCards.map(([label,value,note])=>`<div class="card stat"><span>${label}</span><b>${value}</b><span>${note}</span></div>`).join('');
  $('#overviewFloors').innerHTML=Object.entries(analytics.floors).map(([name,v])=>`<div class="bar-row"><b>${name}</b><div class="bar"><i style="width:${v.occupancy}%"></i></div><span>${v.occupancy}%</span></div>`).join('');
  $('#overviewOperations').innerHTML=`<div class="notice">Entries today: ${analytics.entries_today}</div><div class="notice">Exits today: ${analytics.exits_today}</div><div class="notice">Reserved: ${counts.reserved}</div><div class="notice">Disabled: ${counts.disabled}</div>`;
  $('#floorBars') && ($('#floorBars').innerHTML=Object.entries(state.floors).map(([n,v])=>`<div>${n}: ${v.occupied}/${v.total}</div>`).join(''));
  $('#slotTable tbody').innerHTML=slots.map(s=>`<tr><td>${s.id}</td><td>${s.floor}</td><td>${s.zone}</td><td>${s.category}</td><td>${s.status}</td></tr>`).join('');
  $('#zoneCards').innerHTML=Object.entries(state.zones).map(([name,v])=>`<div class="card"><h3>${name}</h3><b>${v.available}</b> available / ${v.total}<br><span class="muted">${v.occupied} occupied</span></div>`).join('');
  const ev=await api('ev');$('#evCards').innerHTML=`<div class="card"><h3>EV availability</h3><b>${ev.available}</b> available</div><div class="card"><h3>EV occupied</h3><b>${ev.occupied}</b></div><div class="card"><h3>EV slots</h3>${ev.slots.map(s=>`${s.id}: ${s.status}`).join('<br>')}</div>`;
  const history=await api('history'); renderHistory(history.visits);
  await loadReservations();await loadNotifications();await loadDetections();
  const billing=state.recent.filter(v=>v.exit); $('#billingList').innerHTML=billing.length?billing.map(v=>`<div class="notice">${v.ticket} · ${v.plate} · ₹${v.fee||0}</div>`).join(''):'<p class="muted">No billing records yet.</p>';
  $('#revenueStats').innerHTML=[['Daily revenue','₹'+analytics.revenue_today],['Monthly revenue','₹'+analytics.revenue_month],['Exits today',analytics.exits_today]].map(([l,v])=>`<div class="card stat"><span>${l}</span><b>${v}</b></div>`).join('');
  $('#analyticsStats').innerHTML=[['Capacity',analytics.capacity],['Occupancy',analytics.occupancy_pct+'%'],['Available',analytics.available],['Entries',analytics.entries_today],['Exits',analytics.exits_today],['Monthly revenue','₹'+analytics.revenue_month]].map(([l,v])=>`<div class="card stat"><span>${l}</span><b>${v}</b></div>`).join('');
  $('#analyticsFloors').innerHTML=Object.entries(analytics.floors).map(([n,v])=>`<div class="bar-row"><b>${n}</b><div class="bar"><i style="width:${v.occupancy}%"></i></div><span>${v.occupancy}%</span></div>`).join('');
  $('#analyticsCategories').innerHTML=Object.entries(analytics.categories).map(([k,v])=>`<div class="bar-row"><b>${k}</b><div class="bar"><i style="width:${v?100:0}%"></i></div><span>${v}</span></div>`).join('');
  worldView?.draw(); worldView?.resetView(); worldView?.resize();
}

function renderHistory(visits){
  $('#historyTable tbody').innerHTML=visits.map(v=>`<tr><td>${v.plate}</td><td>${v.ticket}</td><td>${v.kind}</td><td>${v.slot||'—'}</td><td>${new Date(v.entry*1000).toLocaleString()}</td><td>${v.exit?new Date(v.exit*1000).toLocaleString():'Inside'}</td><td>${v.fee??'—'}</td></tr>`).join('');
}

async function loadReservations(){
  const data=await api('reservations');
  $('#reservationList').innerHTML=data.reservations.length?data.reservations.map(r=>`<div class="notice">${r.plate} · ${r.slot||'unallocated'} · ${r.category} · ${r.status}</div>`).join(''):'<p class="muted">No reservations.</p>';
}
async function loadNotifications(){
  const data=await api('notifications');
  $('#notificationList').innerHTML=data.notifications.length?data.notifications.map(n=>`<div class="notice">${n.severity.toUpperUpper?.()||n.severity}: ${n.title}<br>${n.message}</div>`).join(''):'<p class="muted">No notifications.</p>';
}
async function loadDetections(){
  const data=await api('detections');
  $('#detectionHistory').innerHTML=data.detections.length?data.detections.slice(0,8).map(d=>`<div class="notice">${new Date(d.created*1000).toLocaleString()} · ${d.source} · ${d.count} vehicles</div>`).join(''):'<p class="muted">No saved detections.</p>';
}

$('#floors').addEventListener('click',e=>{
  if(e.target.tagName!== 'BUTTON')return;floor=e.target.textContent;
  $$('#floors button').forEach(b=>b.classList.toggle('active',b===e.target));
  worldView?.clearSelection();
  worldView?.draw();
  worldView?.resetView();
});

$('#demoVehicleVariety').addEventListener('change',()=>worldView?.draw());

$('#entryBtn').onclick=async()=>{
  try{
    const data=await api('entry/smart',{plate:$('#entryPlate').value,kind:$('#entryKind').value,category:$('#entryCategory').value,floor:$('#entryFloor').value||null});
    $('#entryResult').innerHTML=`<b>Ticket ${data.ticket}</b><br>Slot ${data.slot}<br>Barrier ${data.barrier}`;
    toast(`Allocated ${data.slot}; entry barrier open`);await refresh();
  }catch(e){toast(e.message,true)}
};

$('#plateOcrBtn').onclick=async()=>{
  const file=$('#plateOcrFile').files[0];
  if(!file)return toast('Choose a JPG or PNG plate image',true);
  const form=new FormData();form.append('file',file);
  $('#plateOcrBtn').disabled=true;$('#ocrStatus').textContent='Running OCR…';
  try{
    const data=await api('ocr/plate',form);
    if(data.plate)$('#entryPlate').value=data.plate;
    $('#ocrStatus').textContent=data.plate?
      `OCR suggestion: ${data.plate}. Confirm or manually correct before entry.`:
      'No reliable plate text found. Enter or correct the plate manually.';
  }catch(e){$('#ocrStatus').textContent=e.message;toast(e.message,true)}
  finally{$('#plateOcrBtn').disabled=false}
};

$('#exitBtn').onclick=async()=>{
  const lookup=$('#exitLookup').value.trim();
  if(!lookup)return toast('Enter a ticket or number plate',true);
  try{
    const data=/^PV-/i.test(lookup)?await api('exit',{ticket:lookup,paid:true}):await api('exit/plate',{plate:lookup,paid:true});
    await refresh();
    $('#receipt').innerHTML=`<div class="receipt"><h3>ParkVision AI receipt</h3><b>${data.ticket}</b><p>Plate: ${data.plate}<br>Slot: ${data.slot}<br>Duration: ${data.duration_minutes} min<br><b>Total: ₹${data.fee}</b></p><button class="action" onclick="window.print()">Print receipt</button></div>`;
  }catch(e){toast(e.message,true)}
};

let selectedAiFile = null;
let aiPreviewUrl = null;

$('#aiFile').addEventListener('change', () => {
  const file = $('#aiFile').files[0];
  selectedAiFile = null;
  $('#detectBtn').disabled = true;
  $('#detectPreview').innerHTML = '';
  if (aiPreviewUrl) { URL.revokeObjectURL(aiPreviewUrl); aiPreviewUrl = null; }
  if (!file) {
    $('#aiPreview').textContent = 'No image selected';
    $('#aiUploadStatus').textContent = 'Choose a JPG or PNG image.';
    return;
  }
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  if (!['jpg', 'jpeg', 'png'].includes(extension)) {
    $('#aiPreview').textContent = 'Unsupported format';
    $('#aiUploadStatus').textContent = 'Unsupported format. Choose a JPG, JPEG or PNG image.';
    toast('Unsupported format. Choose a JPG or PNG image.', true);
    return;
  }
  aiPreviewUrl = URL.createObjectURL(file);
  const preview = new Image();
  preview.onload = () => {
    selectedAiFile = file;
    $('#detectBtn').disabled = false;
    $('#aiPreview').innerHTML = '';
    $('#aiPreview').append(preview);
    preview.style.maxWidth = '100%';
    preview.style.maxHeight = '420px';
    $('#aiUploadStatus').textContent = `Selected: ${file.name} (${preview.naturalWidth} × ${preview.naturalHeight})`;
  };
  preview.onerror = () => {
    $('#aiPreview').textContent = 'Corrupted image';
    $('#aiUploadStatus').textContent = 'The selected file is not a readable JPG or PNG image.';
    toast('Corrupted image: the file could not be decoded.', true);
  };
  preview.src = aiPreviewUrl;
});

$('#detectBtn').onclick = async () => {
  if (!selectedAiFile) return toast('Choose a valid JPG or PNG image first.', true);
  const form = new FormData();
  form.append('file', selectedAiFile);
  $('#detectBtn').disabled = true;
  $('#detectBtn').textContent = 'Running YOLO Detection…';
  $('#aiUploadStatus').textContent = 'Detecting vehicles…';
  try {
    const data = await api('detect', form);
    $('#detectPreview').innerHTML = `<img src="${data.image}" alt="YOLO processed image" style="max-width:100%;max-height:420px">`;
    $('#detections').innerHTML = `<b>${data.count} vehicle(s) detected</b><br>` +
      (data.found.length ? data.found.map(x => `${x.kind} · ${(x.confidence * 100).toFixed(1)}%`).join('<br>') : 'No supported vehicles detected.');
    $('#aiUploadStatus').textContent = 'Detection complete.';
    await loadDetections();
  } catch (error) {
    $('#aiUploadStatus').textContent = error.message;
    toast(error.message, true);
  } finally {
    $('#detectBtn').disabled = false;
    $('#detectBtn').textContent = 'Run YOLO Detection';
  }
};

$('#cctvUseBtn').onclick=()=>{
  const file=$('#cctvFile').files[0];if(!file)return toast('Choose a CCTV snapshot',true);
  $('#cctvPreview').className='';$('#cctvPreview').innerHTML=`<img src="${URL.createObjectURL(file)}" alt="Uploaded CCTV snapshot"><p class="muted">Uploaded snapshot — no live camera connected</p>`;
};

$('#reserveBtn').onclick=async()=>{
  try{await api('reservations',{plate:$('#reservePlate').value,category:$('#reserveCategory').value,zone:$('#reserveZone').value,start_time:Number($('#reserveStart').value||Date.now()/1000)});toast('Reservation created');await refresh();}catch(e){toast(e.message,true)}
};

$('#noticeBtn').onclick=async()=>{
  try{await api('notifications',{severity:$('#noticeSeverity').value,title:$('#noticeTitle').value,message:$('#noticeMessage').value});toast('Notification published');await refresh();}catch(e){toast(e.message,true)}
};

$('#settingsBtn').onclick=async()=>{
  try{await api('settings',{facility_name:$('#settingFacility').value,occupancy_alert_threshold:$('#settingThreshold').value});toast('Settings saved');}catch(e){toast(e.message,true)}
};
