# tw-einvoice-vision

台灣電子發票 **Gemini Vision 結構化抽取** + **規則交叉驗證** + **經濟部商工登記統編查詢**。

從開源進貨與應付帳款管理平台 [InDocument](../../README.md) 抽出的獨立 MIT 套件。

## 為什麼不用純 QR Code 解碼？

手機實拍的台灣電子發票證明聯常有熱感紙皺摺、反光、透視變形與低解析度，純 JS QR 解碼器在實務現場失誤率高。本套件直接以 Gemini Vision 讀取紙面文字，並搭配：
- **抗幻想系統提示詞**：明確禁止模型編造 QR payload 或猜測看不清的數字
- **JSON Schema + Zod 雙層驗證**
- **Server 端規則對拍**：發票字軌格式、台灣 8 碼統編 checksum、日期合理性、未稅＋稅額＝總計對拍、三級信心度降級
- **經濟部商工登記 API 查詢**：自動查公司登記與商業登記雙資料集（含 1 小時快取與 5xx retry）

## 安裝與建置

```bash
cd packages/tw-einvoice-vision
npm install
npm run build
```

（若已發佈至 npm：`npm install tw-einvoice-vision`）

## 使用範例

```ts
import { readFile } from 'node:fs/promises';
import {
  extractAndValidateEinvoice,
  lookupTaxId,
  isValidTaiwanTaxId,
} from 'tw-einvoice-vision';

const imageBuffer = await readFile('./receipt.jpg');

const { result, validation, error } = await extractAndValidateEinvoice({
  imageBuffer,
  mimeType: 'image/jpeg',
  apiKey: process.env.GEMINI_API_KEY, // 預設讀取環境變數
  model: 'gemini-2.5-flash',
});

if (result && validation) {
  console.log('發票號碼:', result.invoiceNumber);
  console.log('總計:', result.totalAmount);
  console.log('最終信心度:', validation.finalConfidence, validation.warnings);

  if (result.sellerTaxId && isValidTaiwanTaxId(result.sellerTaxId)) {
    const company = await lookupTaxId(result.sellerTaxId);
    console.log('賣方公司:', company?.name, company?.address);
  }
} else {
  console.error('辨識失敗:', error);
}
```

## License

MIT — 見 [`LICENSE`](LICENSE)。
