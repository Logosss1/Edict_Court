// 定时旨意 were removed in the slim build; old scheduled edicts still carry their note.
import type { Task } from '../../shared/types';

export function scheduleNote(t: Task): string {
  const s = t.schedule;
  if (!s) return '';
  const cap =
    s.permission === 'readonly' ? '只读：不改文件、不执行命令，把发现和建议写进结论'
    : s.permission === 'ask' ? '每次改文件、执行命令都要等皇上批准'
    : '在本旨意自己的工作树里可以放手改文件、执行命令（高风险操作仍须皇上确认），结案时由皇上决定合不合并';
  return `【定时旨意】这道旨意是按皇上排定的时间自动下达的（「${s.title}」），皇上此刻可能不在跟前。能自己合理判断的照常办，不要为小事请旨。本旨意的权限：${cap}。`;
}
