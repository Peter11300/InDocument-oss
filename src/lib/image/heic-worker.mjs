// heic.ts 的解碼執行緒。壞檔會讓 heic-decode 永遠沒有結果、不歸還記憶體，或卡在迴圈裡，
// 所以每張照片用一條自己的執行緒，出事就整條結束。
import { parentPort, workerData } from 'node:worker_threads';
import decodeHeic from 'heic-decode';

const [image] = await decodeHeic.all({ buffer: workerData.input });
const { width, height } = image;
if (width * height > workerData.maxPixels) throw new Error(`HEIC 尺寸過大：${width}x${height}`);
const { data } = await image.decode();
parentPort.postMessage({ width, height, data }, [data.buffer]);
