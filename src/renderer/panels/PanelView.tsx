import type { PanelId } from '../store';
import { Kanban } from './Kanban';
import { Memorials } from './Memorials';
import { AuditPanel } from './Audit';
import { Help } from './Help';
import { SettingsView } from '../settings/SettingsView';

export function PanelView({ panel }: { panel: PanelId }) {
  switch (panel) {
    case 'kanban':
      return <Kanban />;
    case 'memorials':
      return <Memorials />;
    case 'audit':
      return <AuditPanel />;
    case 'help':
      return <Help />;
    case 'settings':
      return <SettingsView />;
    default:
      return null;
  }
}
