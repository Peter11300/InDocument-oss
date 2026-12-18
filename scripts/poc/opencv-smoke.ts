/**
 * @techstark/opencv-js smoke test — 確認 Node 能載入 + 跑基本 ops
 */
async function main() {
  console.log('▶ 載入 @techstark/opencv-js...');
  const t0 = Date.now();
  const cvModule = await import('@techstark/opencv-js');
  const cv = (cvModule as any).default ?? cvModule;
  console.log(`  載入完: ${Date.now() - t0}ms`);

  // 等 runtime ready（WASM 非同步初始化）
  console.log('▶ 等 runtime ready...');
  const t1 = Date.now();
  await new Promise<void>((resolve) => {
    if (cv.Mat) return resolve(); // 已 ready
    (cv as any).onRuntimeInitialized = () => resolve();
  });
  console.log(`  ready: ${Date.now() - t1}ms`);

  // 試 alloc 一個 Mat
  console.log('▶ 試 alloc Mat...');
  const m = new cv.Mat(100, 100, cv.CV_8UC4);
  console.log(`  Mat: rows=${m.rows} cols=${m.cols} channels=${m.channels()}`);
  m.delete();

  console.log('\n✓ OpenCV.js 在 Node 可用');
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
