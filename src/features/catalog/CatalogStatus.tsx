import { Badge } from '../../components/ui';
import type { CatalogItem, ValidCatalogItem } from '../../domain/catalogItem';

export function itemStatusBadge(item: CatalogItem) {
  if (item.status === 'ready') return <Badge tone="accent">Připravený</Badge>;
  if (item.status === 'upcoming') return <Badge>Připravuje se</Badge>;
  return <Badge tone="danger">Nedostupný</Badge>;
}

/** Stav klíče podle `test.json` (soubor klíče se v katalogu nikdy nenačítá). */
export function keyStatusText(item: ValidCatalogItem): string {
  const key = item.test.answerKey;
  if (!key) return 'Klíč odpovědí není k dispozici';
  if (key.status === 'verified') return 'Klíč odpovědí je označen jako ověřený';
  return 'Klíč odpovědí je neověřený (nebude použit k hodnocení)';
}
