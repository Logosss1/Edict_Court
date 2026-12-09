// 设置中心: page registry (left nav groups, icons, search keywords).
import type { SettingsSection } from '../store';

export interface SectionInfo {
  id: SettingsSection;
  label: string;
  icon: string;
  /** extra words the settings search matches */
  keywords: string;
  /** shows a 新 tag in the nav (2.0 additions) */
  isNew?: boolean;
}

/** 2.3 (slim): three pages. Old page ids still open the page that now holds them (see PAGE_OF). */
export const SETTINGS_GROUPS: { title: string; items: SectionInfo[] }[] = [
  {
    title: '设置',
    items: [
      { id: 'providers', label: '模型', icon: 'cpu', keywords: '模型 服务商 API Key base_url 协议 OpenAI Anthropic 测试连接 自动查找 Ollama 路由 强模型 经济模型 审查模型 思考程度' },
      { id: 'permissions', label: '权限与运行', icon: 'shield', keywords: '权限 只读 询问 自动编辑 全自动 允许规则 预算 token 费用上限 打回上限 确认计划 细问 需求对照 工作树 git worktree 分支 合并 丢弃' },
      { id: 'advanced', label: '高级', icon: 'settings', keywords: '外部智能体 客卿 Claude Code Codex Gemini ACP MCP 外部工具 mcp.json 联网 搜索 网页 外观 主题 深色 通知 存储 备份 数据目录 SQLite' },
    ],
  },
];

/** Which of the three pages shows an old page id. */
export const PAGE_OF: Record<SettingsSection, SettingsSection> = {
  providers: 'providers', routing: 'providers',
  permissions: 'permissions', runtime: 'permissions', worktrees: 'permissions', canon: 'permissions',
  advanced: 'advanced', mcp: 'advanced', web: 'advanced', appearance: 'advanced', storage: 'advanced', skills: 'advanced', attendants: 'advanced', lsp: 'advanced', guests: 'advanced', acp: 'advanced',
  audit: 'audit', help: 'help',
};

export const SECTIONS: SectionInfo[] = SETTINGS_GROUPS.flatMap((g) => g.items);
