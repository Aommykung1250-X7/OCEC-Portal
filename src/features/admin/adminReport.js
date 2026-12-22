import { reportRow as baseRow } from '../../../shared/adminRows.js';
export * from '../../../shared/adminRows.js';
const logos = import.meta.glob('../home/exam-logos/*.png', { eager: true, import: 'default' });
export const examLogo = id => logos['../home/exam-logos/' + id + '.png'];

export function reportRow(item) {
  return { ...baseRow(item), logo: examLogo(item.competitions?.[0]?.id) };
}
