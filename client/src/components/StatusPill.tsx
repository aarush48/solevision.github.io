import React from 'react';
import { useI18n } from '../i18n';
import { Icon, IconName } from './Icons';

const ICONS: Record<string, IconName> = {
  draft: 'edit',
  processing: 'rotate',
  ready: 'check',
  failed: 'alert',
};

export function StatusPill({ status }: { status: string }) {
  const { t } = useI18n();
  const known = ['draft', 'processing', 'ready', 'failed'].includes(status);
  const cls = known ? status : 'draft';
  return (
    <span className={`pill ${cls}`}>
      <Icon name={ICONS[cls]} size={14} strokeWidth={2.6} />
      {t(`status.${cls}`)}
    </span>
  );
}
