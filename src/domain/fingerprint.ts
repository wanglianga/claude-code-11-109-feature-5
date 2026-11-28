// 内容指纹：确认校样时固化，内容/顺序/份数变化后指纹不再匹配
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a(input: string): string {
  let hash = FNV_OFFSET;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  // 转为无符号 32 位十六进制
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface FingerprintInput {
  /** 当前正文顺序下的页面（id + 标题 + 正文） */
  pagesInOrder: Array<{ id: string; title: string; body: string }>;
  copies: number;
}

/** 由真实页内容与份数计算稳定指纹；空白页位不参与（它们由计划推导） */
export function computeFingerprint(input: FingerprintInput): string {
  const payload = JSON.stringify({
    v: 1,
    copies: input.copies,
    pages: input.pagesInOrder.map((p) => [p.id, p.title, p.body]),
  });
  return fnv1a(payload);
}
