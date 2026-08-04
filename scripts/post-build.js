import { copyFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const projectRoot = join(__dirname, '..');
const distDir = join(projectRoot, 'dist');
const pdfjsRoot = join(projectRoot, 'node_modules', 'pdfjs-dist');

function copyDirectory(srcDir, destDir) {
  if (process.platform === 'win32') {
    mkdirSync(destDir, { recursive: true });
    const result = spawnSync(
      'robocopy',
      [srcDir, destDir, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/nc', '/ns', '/np'],
      { encoding: 'utf8' }
    );
    // robocopy: 0/1 都算成功；>=8 才是失败
    if ((result.status ?? 0) >= 8) {
      throw new Error(
        `robocopy 复制失败 (${result.status}): ${srcDir} -> ${destDir}\n${result.stderr || result.stdout || ''}`
      );
    }
    return;
  }

  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    const srcPath = join(srcDir, entry);
    const destPath = join(destDir, entry);
    if (statSync(srcPath).isDirectory()) {
      copyDirectory(srcPath, destPath);
    } else {
      copyFileSync(srcPath, destPath);
    }
  }
}

try {
  const manifestSrc = join(projectRoot, 'manifest.json');
  const manifestDest = join(distDir, 'manifest.json');
  copyFileSync(manifestSrc, manifestDest);
  console.log('✓ manifest.json copied to dist/');

  const iconsSrcDir = join(projectRoot, 'public', 'icons');
  const iconsDestDir = join(distDir, 'icons');

  if (!existsSync(iconsDestDir)) {
    mkdirSync(iconsDestDir, { recursive: true });
  }

  if (existsSync(iconsSrcDir)) {
    const iconFiles = readdirSync(iconsSrcDir).filter(f => f.endsWith('.png'));
    for (const file of iconFiles) {
      copyFileSync(join(iconsSrcDir, file), join(iconsDestDir, file));
    }
    console.log(`✓ ${iconFiles.length} icon files copied to dist/icons/`);
  }

  const workerSrc = join(pdfjsRoot, 'build', 'pdf.worker.min.mjs');
  if (!existsSync(workerSrc)) {
    throw new Error(`未找到 PDF.js worker: ${workerSrc}`);
  }
  copyFileSync(workerSrc, join(distDir, 'pdf.worker.min.mjs'));
  console.log('✓ pdf.worker.min.mjs copied to dist/');

  const pdfjsAssetsDir = join(distDir, 'pdfjs');
  mkdirSync(pdfjsAssetsDir, { recursive: true });

  for (const dirName of ['cmaps', 'standard_fonts']) {
    const srcDir = join(pdfjsRoot, dirName);
    const destDir = join(pdfjsAssetsDir, dirName);
    if (!existsSync(srcDir)) {
      throw new Error(`未找到 PDF.js 资源目录: ${srcDir}`);
    }
    copyDirectory(srcDir, destDir);
    console.log(`✓ pdfjs/${dirName} copied to dist/`);
  }

  console.log('\n✅ 构建完成！可以加载 dist/ 目录到浏览器。');
} catch (error) {
  console.error('构建后处理失败:', error);
  process.exit(1);
}
