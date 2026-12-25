/**
 * Lightweight interactive 3D miniature Indian student neighbourhood diorama
 * using Three.js when WebGL & motion are permitted, with crisp illustrated SVG fallback.
 */
export async function mountNeighbourhoodScene(container) {
  if (!container) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderSvgFallback = () => {
    container.innerHTML = `
      <svg viewBox="0 0 460 320" class="w-full h-full rounded-2xl" role="img" aria-label="Illustrated student neighbourhood with PGs, tiffin cafe, trees, and location pins">
        <defs>
          <linearGradient id="skyWarm" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#FFF3CC"/>
            <stop offset="100%" stop-color="#FFE7DF"/>
          </linearGradient>
        </defs>
        <rect width="460" height="320" rx="22" fill="url(#skyWarm)"/>
        <circle cx="380" cy="64" r="32" fill="#FFD76A" opacity="0.85"/>
        <!-- Ground & Campus Road -->
        <path d="M0 245 Q230 225 460 245 L460 320 L0 320 Z" fill="#174C3C"/>
        <path d="M0 278 Q230 258 460 278" stroke="#FFF8F0" stroke-width="3" stroke-dasharray="12 10" fill="none" opacity="0.6"/>
        <!-- PG Building Left -->
        <rect x="44" y="132" width="110" height="118" rx="10" fill="#FFF8F0" stroke="#191919" stroke-width="3"/>
        <path d="M36 136 L99 94 L162 136 Z" fill="#F45D32" stroke="#191919" stroke-width="3" stroke-linejoin="round"/>
        <rect x="64" y="155" width="22" height="24" rx="4" fill="#FFD76A" stroke="#191919" stroke-width="2"/>
        <rect x="112" y="155" width="22" height="24" rx="4" fill="#FFD76A" stroke="#191919" stroke-width="2"/>
        <rect x="86" y="202" width="26" height="48" rx="4" fill="#174C3C" stroke="#191919" stroke-width="2"/>
        <!-- Mess & Tiffin Cafe Center -->
        <rect x="182" y="154" width="104" height="96" rx="12" fill="#FFFFFF" stroke="#191919" stroke-width="3"/>
        <rect x="176" y="142" width="116" height="22" rx="8" fill="#174C3C" stroke="#191919" stroke-width="3"/>
        <text x="234" y="157" text-anchor="middle" font-size="10" font-weight="800" fill="#FFD76A" font-family="DM Sans, sans-serif">TIFFIN &amp; MESS</text>
        <rect x="200" y="182" width="68" height="34" rx="6" fill="#FFE7DF" stroke="#191919" stroke-width="2"/>
        <!-- Hostel Tower Right -->
        <rect x="312" y="110" width="100" height="140" rx="12" fill="#FFF8F0" stroke="#191919" stroke-width="3"/>
        <rect x="330" y="132" width="22" height="22" rx="4" fill="#174C3C" opacity="0.8"/>
        <rect x="370" y="132" width="22" height="22" rx="4" fill="#FFD76A" stroke="#191919" stroke-width="2"/>
        <rect x="330" y="170" width="22" height="22" rx="4" fill="#FFD76A" stroke="#191919" stroke-width="2"/>
        <rect x="370" y="170" width="22" height="22" rx="4" fill="#174C3C" opacity="0.8"/>
        <!-- Location Pins -->
        <g transform="translate(86, 58)">
          <path d="M14 0C21.7 0 28 6.3 28 14C28 24.5 14 36 14 36C14 36 0 24.5 0 14C0 6.3 6.3 0 14 0Z" fill="#F45D32" stroke="#191919" stroke-width="2.5"/>
          <circle cx="14" cy="14" r="5" fill="#FFF8F0"/>
        </g>
        <g transform="translate(348, 72)">
          <path d="M14 0C21.7 0 28 6.3 28 14C28 24.5 14 36 14 36C14 36 0 24.5 0 14C0 6.3 6.3 0 14 0Z" fill="#174C3C" stroke="#191919" stroke-width="2.5"/>
          <circle cx="14" cy="14" r="5" fill="#FFD76A"/>
        </g>
        <!-- Trees -->
        <circle cx="168" cy="220" r="18" fill="#174C3C" stroke="#191919" stroke-width="2.5"/>
        <circle cx="300" cy="222" r="16" fill="#236B55" stroke="#191919" stroke-width="2.5"/>
      </svg>
    `;
  };

  if (prefersReduced) {
    renderSvgFallback();
    return;
  }

  try {
    const THREE = await import('/vendor/three.module.min.js');
    const width = container.clientWidth || 460;
    const height = container.clientHeight || 320;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.style.borderRadius = '20px';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#FFF3CC');

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(7.5, 6.4, 9.2);
    camera.lookAt(0, 1.0, 0);

    const ambient = new THREE.AmbientLight(0xfff8f0, 1.45);
    scene.add(ambient);
    const dir = new THREE.DirectionalLight(0xffffff, 1.3);
    dir.position.set(6, 11, 7);
    scene.add(dir);

    const group = new THREE.Group();
    scene.add(group);

    // Base plinth
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(5.2, 5.4, 0.45, 32),
      new THREE.MeshStandardMaterial({ color: 0x174c3c, roughness: 0.7 })
    );
    base.position.y = -0.25;
    group.add(base);

    // Road strip
    const road = new THREE.Mesh(
      new THREE.BoxGeometry(9.2, 0.08, 1.3),
      new THREE.MeshStandardMaterial({ color: 0x191919, roughness: 0.8 })
    );
    road.position.set(0, 0.01, 1.9);
    group.add(road);

    const makeBuilding = (x, z, w, h, d, bodyColor, roofColor) => {
      const b = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.6 })
      );
      body.position.y = h / 2;
      b.add(body);
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(Math.max(w, d) * 0.78, 0.9, 4),
        new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.5 })
      );
      roof.position.y = h + 0.45;
      roof.rotation.y = Math.PI / 4;
      b.add(roof);
      b.position.set(x, 0, z);
      group.add(b);
    };

    makeBuilding(-2.3, -0.5, 1.8, 2.2, 1.6, 0xfff8f0, 0xf45d32); // PG Home
    makeBuilding(0.1, -0.9, 1.6, 1.4, 1.5, 0xffffff, 0x174c3c);  // Mess Kitchen
    makeBuilding(2.3, -0.3, 1.7, 2.8, 1.6, 0xf6ece0, 0xf45d32); // Student Hostel

    // Stylized trees
    const addTree = (x, z) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.6, 8), new THREE.MeshStandardMaterial({ color: 0x524d47 }));
      trunk.position.set(x, 0.3, z);
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 12), new THREE.MeshStandardMaterial({ color: 0x227057 }));
      crown.position.set(x, 0.85, z);
      group.add(trunk, crown);
    };
    addTree(-3.4, 0.9);
    addTree(1.2, 0.8);
    addTree(3.5, 1.0);

    // Floating location pins
    const pins = [];
    const addPin = (x, y, z, color) => {
      const pin = new THREE.Group();
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 16), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.18 }));
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.45, 16), new THREE.MeshStandardMaterial({ color }));
      tip.rotation.x = Math.PI;
      tip.position.y = -0.3;
      pin.add(head, tip);
      pin.position.set(x, y, z);
      pin.userData.baseY = y;
      group.add(pin);
      pins.push(pin);
    };
    addPin(-2.3, 3.6, -0.5, 0xf45d32);
    addPin(0.1, 2.7, -0.9, 0xffd76a);
    addPin(2.3, 4.2, -0.3, 0x174c3c);

    let pointerX = 0;
    let rafId = null;
    container.addEventListener('pointermove', (e) => {
      const rect = container.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / rect.width - 0.5) * 0.6;
    });

    const clock = new THREE.Clock();
    const tick = () => {
      if (!container.isConnected) {
        cancelAnimationFrame(rafId);
        renderer.dispose();
        return;
      }
      const t = clock.getElapsedTime();
      group.rotation.y = Math.sin(t * 0.35) * 0.22 + pointerX;
      pins.forEach((p, idx) => {
        p.position.y = p.userData.baseY + Math.sin(t * 2.1 + idx) * 0.14;
      });
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    tick();
  } catch {
    renderSvgFallback();
  }
}
