import { CalendarDays, ChevronDown } from 'lucide-react';
import { formatGregorianCompetitionYear } from '../../competitionDisplay.js';

export function AdminYearSelect({ years, value, onChange, disabled, allValue = '' }) {
  return (
    <label className="admin-year-select">
      <CalendarDays size={17} />
      <select aria-label="ปีการศึกษา" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
        <option value={allValue}>ทุกปี</option>
        {years.map(year => <option key={year} value={year}>ปี {formatGregorianCompetitionYear(year)}</option>)}
      </select>
      <ChevronDown className="import-chevron" size={15} aria-hidden="true" />
    </label>
  );
}
