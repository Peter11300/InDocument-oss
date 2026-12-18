/**
 * 字串字典 + 格式化 helper。
 * 整站不可繞過 formatTWD / formatDate，避免格式不一致。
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

const DATE_SHORT = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'short' });

export function formatTWD(value: string | number | null | undefined, exact = false): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'string' ? parseFloat(value) : value;
  if (Number.isNaN(n)) return '—';
  return exact ? TWD_EXACT.format(n) : TWD.format(n);
}

export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return '—';
  const dateObj = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(dateObj.getTime())) return '—';
  return DATE_SHORT.format(dateObj);
}

export function formatRelativeDays(d: Date | string): string {
  const dateObj = typeof d === 'string' ? new Date(d) : d;
  const today = new Date();
  const diffMs = dateObj.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days === 0) return '今天';
  if (days > 0) return `${days} 天後`;
  return `逾期 ${Math.abs(days)} 天`;
}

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
