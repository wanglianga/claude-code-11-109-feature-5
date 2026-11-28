// 领域核心类型定义

/** 一个逻辑页：拥有稳定身份，内容可编辑、顺序可调整 */
export interface LogicPage {
  /** 稳定身份，重新排程、重开工程后保持不变 */
  id: string;
  /** 正文标题（样页文字） */
  title: string;
  /** 正文段落（样页文字） */
  body: string;
}

/** 印刷面：一张双面纸的正面或背面 */
export interface PressSide {
  /** 纸序号，从 0 起 */
  sheetIndex: number;
  /** front = 正面，back = 背面 */
  side: 'front' | 'back';
  /** 该面左页位上的局部页号（1..P）；空页位为 null */
  leftSlot: number | null;
  /** 该面右页位上的局部页号 */
  rightSlot: number | null;
}

/** 一张双面纸：正面 + 背面 */
export interface PressSheet {
  /** 纸序号，从 0 起（题目中的 k） */
  sheetIndex: number;
  front: PressSide;
  back: PressSide;
}

/** 一个书帖：P 个页位、P/4 张双面纸 */
export interface Signature {
  /** 帖在整本中的序号，从 0 起 */
  signatureIndex: number;
  /** 帖规格：8 或 12 */
  capacity: 8 | 12;
  /** 实际占用的真实逻辑页数（<= capacity，不足部分为空白页位） */
  realPageCount: number;
  /** 空白页位数（仅允许出现在整本正文末尾） */
  blankCount: number;
  /** 局部页号(1..P) -> 逻辑页 id；空白页位不在表中 */
  slotToPageId: Record<number, string>;
  /** 该帖包含的双面纸，按 k=0.. 排列 */
  sheets: PressSheet[];
}

/** 编排策略 */
export type PlanStrategy = 'paper-first' | 'uniform-first';

/** 一份完整拼版计划 */
export interface ImpositionPlan {
  /** 计划生成时的逻辑页 id 顺序（稳定身份序列） */
  pageOrder: string[];
  /** 份数 */
  copies: number;
  /** 空白上限 */
  blankLimit: number;
  /** 完成时间上限（分钟）；null 表示不限制 */
  timeLimit: number | null;
  strategy: PlanStrategy;
  signatures: Signature[];
  /** 统计信息 */
  stats: PlanStats;
  /** 计划是否满足全部约束（空白上限、时间上限） */
  feasible: boolean;
  /** 不可行原因（feasible=false 时填充） */
  violations: string[];
  /** 取舍说明 */
  tradeoffNote: string;
}

export interface PlanStats {
  /** 真实逻辑页数 */
  realPages: number;
  /** 帖数 */
  signatureCount: number;
  /** 使用到的帖规格种类数（决定准备时间收几次） */
  templateKinds: number;
  /** 双面纸张数（每 4 个逻辑页一张纸，空白也占页位） */
  sheetCount: number;
  /** 空白页位数 */
  blankCount: number;
  /** 准备时间（分钟，按模板种类各收一次，每次 6 分钟） */
  setupMinutes: number;
  /** 印刷时间（分钟，每张双面纸 1 分钟 × 份数） */
  printMinutes: number;
  /** 装订时间（分钟，每帖 2 分钟 × 份数） */
  bindMinutes: number;
  /** 总工时（分钟） */
  totalMinutes: number;
}

/** 校样状态 */
export type ProofStatus = 'draft' | 'pending-review' | 'confirmed';

/** 校样确认时记录的内容指纹与统计快照 */
export interface ProofSnapshot {
  /** 确认时的内容/顺序/份数指纹 */
  fingerprint: string;
  pageCount: number;
  copies: number;
  confirmedAt: number;
}

/** IndexedDB 中持久化的工程文档 */
export interface ProjectDocument {
  id: string;
  name: string;
  pages: LogicPage[];
  /** 当前正文顺序（LogicPage id 序列） */
  pageOrder: string[];
  copies: number;
  blankLimit: number;
  timeLimit: number | null;
  strategy: PlanStrategy;
  plan: ImpositionPlan | null;
  proofStatus: ProofStatus;
  /** 已确认校样的快照；计划转待重审后仍保留，用于说明旧文件对应旧内容 */
  confirmedSnapshot: ProofSnapshot | null;
  /** 每次内容/参数变更递增，用于检测确认后变更 */
  contentVersion: number;
  updatedAt: number;
  createdAt: number;
  /** 保存中断恢复标记：写入开始置 true，写入完成置 false */
  saveInProgress: boolean;
  schemaVersion: number;
}

/** 导出的工程 JSON（可下载、可重新打开） */
export interface ProjectExport {
  format: 'imposition-workbench-json';
  schemaVersion: number;
  exportedAt: number;
  project: ProjectDocument;
}

/** 校验结果 */
export interface ValidationResult {
  ok: boolean;
  errors: string[];
  /** 每个逻辑页 id 在整本中出现的次数（正常应为 1） */
  pageOccurrences: Record<string, number>;
  /** 空白页位的全局位置描述列表 */
  blankPositions: string[];
}
