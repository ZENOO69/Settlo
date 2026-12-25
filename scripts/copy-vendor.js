const fs = require('fs');
const path = require('path');

const vendorDir = path.resolve(process.cwd(), 'public', 'vendor');
if (!fs.existsSync(vendorDir)) {
  fs.mkdirSync(vendorDir, { recursive: true });
}

const copies = [
  ['node_modules/gsap/dist/gsap.min.js', 'gsap.min.js'],
  ['node_modules/gsap/dist/ScrollTrigger.min.js', 'ScrollTrigger.min.js'],
  ['node_modules/lucide/dist/umd/lucide.min.js', 'lucide.min.js'],
  ['node_modules/three/build/three.module.min.js', 'three.module.min.js'],
  ['node_modules/three/build/three.core.min.js', 'three.core.min.js'],
];

for (const [srcRel, destName] of copies) {
  const src = path.resolve(process.cwd(), srcRel);
  const dest = path.resolve(vendorDir, destName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
  } else {
    console.warn(`Warning: vendor asset missing at ${src}`);
  }
}

console.log('Vendor assets copied to public/vendor');
