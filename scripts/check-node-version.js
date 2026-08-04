const [major, minor] = process.versions.node.split('.').map(Number);
const ok =
  major >= 23 ||
  (major === 22 && minor >= 12) ||
  major === 21 ||
  (major === 20 && minor >= 19);

if (!ok) {
  console.error(
    `Node.js ${process.versions.node} is too old. Need 20.19+ or 22.12+.`,
  );
  process.exit(1);
}

process.exit(0);
