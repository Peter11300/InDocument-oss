/**
 * 字串字典 + 格式化 helper。
 * 整站不可繞過 formatTWD / formatDate / formatTime / formatDateTime，避免格式不一致。
 */

const TWD = new Intl.NumberFormat('zh-TW', {
  style: 'currency',
  currency: 'TWD',
  maximumFractionDigits: 0,
});

const TWD_EXACT = new Intl.NumberFormat('zh-TW', {
  style: 'currency',
  currency: 'TWD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// 一定要指定時區：正式機是 UTC，不指定會少 8 小時、凌晨還會少一天
const timeZone = 'Asia/Taipei';
const DATE_SHORT = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'short', timeZone });
const HM = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone } as const;
const TIME = new Intl.DateTimeFormat('zh-TW', HM);
const TIME_SECONDS = new Intl.DateTimeFormat('zh-TW', { ...HM, second: '2-digit' });

export function formatTWD(value: string | number | null | undefined, exact = false): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'string' ? parseFloat(value) : value;
  if (Number.isNaN(n)) return '—';
  return exact ? TWD_EXACT.format(n) : TWD.format(n);
}

type DateInput = Date | string | null | undefined;

function formatWith(format: (d: Date) => string, d: DateInput): string {
  if (!d) return '—';
  const dateObj = typeof d === 'string' ? new Date(d) : d;
  return Number.isNaN(dateObj.getTime()) ? '—' : format(dateObj);
}

/** 台灣日期，例如 2026/12/24 */
export const formatDate = (d: DateInput): string => formatWith((x) => DATE_SHORT.format(x), d);

/** 台灣時間（24 小時制），例如 18:45；seconds=true 為 18:45:09 */
export const formatTime = (d: DateInput, seconds = false): string =>
  formatWith((x) => (seconds ? TIME_SECONDS : TIME).format(x), d);

/** 台灣日期加時間，例如 2026/12/24 18:45 */
export const formatDateTime = (d: DateInput): string =>
  formatWith((x) => `${DATE_SHORT.format(x)} ${TIME.format(x)}`, d);

/** 格式化付款條件（避免出現「月結 N 天 30 天」這類重複文案） */
export function formatPaymentTerm(
  type: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM' | string | null | undefined,
  days?: number | null,
): string {
  const d = days ?? 0;
  switch (type) {
    case 'CASH':
      return '現金';
    case 'NET_DAYS':
      return d > 0 ? `進貨後 ${d} 天` : '進貨後付款';
    case 'EOM_NET_DAYS':
      return d > 0 ? `月結 ${d} 天` : '月底結算';
    case 'CUSTOM':
      return '自訂';
    default:
      return '—';
  }
}

export const t = {
  // 全域
  appName: 'InDocument',
  appTagline: '進貨付款管理',

  // 應付帳款
  payables: {
    title: '應付帳款',
    overdue: '已逾期',
    dueSoon: '7 天內到期',
    totalUnpaid: '未付總額',
    dueList: '到期清單',
    noData: '目前沒有應付項目',
    registerPayment: '登記付款',
  },

  // 進貨單
  purchaseOrders: {
    title: '進貨單',
    new: '新增進貨單',
    list: '進貨單列表',
    void: '作廢',
  },

  // 付款狀態
  paymentStatus: {
    PAID: '已付清',
    PARTIAL: '部分已付',
    PARTIAL_OVERDUE: '部分已付（逾期）',
    OVERDUE: '已逾期',
    UNPAID: '未付',
    VOIDED: '已作廢',
  },

  // 付款條件
  paymentTerm: {
    CASH: '現金',
    NET_DAYS: '進貨後 N 天',
    EOM_NET_DAYS: '月結 N 天',
    CUSTOM: '自訂',
  },

  // 動作
  actions: {
    save: '儲存',
    cancel: '取消',
    submit: '送出',
    delete: '刪除',
    confirm: '確認',
    back: '返回',
    edit: '編輯',
  },

  // 錯誤
  errors: {
    network: '網路連線失敗，請稍後再試',
    unauthorized: '請先登入',
    notFound: '找不到資料',
    validation: '輸入資料有誤',
  },
} as const;
