import { useState, useRef, useEffect, useId } from 'react';
import { Check, ChevronLeft, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { DoctorProfile } from '@/lib/types';
import { useLanguage } from '@/context/language-context';
import { WorkIcon, FreeDayIcon, PreAssignedIcon, ExcludedIcon } from '@/components/icons';
import { CHIP_CLASS } from './calendar/chips';

export interface ActiveFilter {
  type: 'doctor' | 'assignment';
  value: string;
  label: string;
}

interface CalendarFilterBarProps {
  doctors: DoctorProfile[];
  activeFilters: ActiveFilter[];
  onFiltersChange: (filters: ActiveFilter[]) => void;
}

type DropdownLevel = 'root' | 'doctor' | 'assignment';

const ASSIGNMENT_OPTIONS = [
  { value: 'Work', labelKey: 'calendar.filter.assignment.work', Icon: WorkIcon },
  { value: 'Free', labelKey: 'calendar.filter.assignment.freeDay', Icon: FreeDayIcon },
  { value: 'Pre-assigned', labelKey: 'calendar.filter.assignment.preassigned', Icon: PreAssignedIcon },
  { value: 'Excluded', labelKey: 'calendar.filter.assignment.excluded', Icon: ExcludedIcon },
] as const;

/**
 * The tick of a filter option. A drawn box, not a checkbox control: the option
 * itself is the button (aria-pressed), and a button cannot hold another one.
 */
function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border border-primary',
        checked && 'bg-primary text-primary-foreground',
      )}
    >
      {checked && <Check className="h-3 w-3" />}
    </span>
  );
}

export function CalendarFilterBar({ doctors, activeFilters, onFiltersChange }: CalendarFilterBarProps) {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [level, setLevel] = useState<DropdownLevel>('root');
  const [searchText, setSearchText] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuId = useId();
  // Escape gives the focus back to the field without opening the menu again.
  const quietFocusRef = useRef(false);

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        close();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const close = () => {
    setIsOpen(false);
    setLevel('root');
    setSearchText('');
  };

  const openRoot = () => {
    setLevel('root');
    setSearchText('');
    setIsOpen(true);
    inputRef.current?.focus();
  };

  // Leaving the widget with Tab (or a click elsewhere) closes the menu. Checked
  // a frame later: moving between levels re-renders the focused button away.
  const handleBlur = () => {
    requestAnimationFrame(() => {
      // Open only while the focus is in the field or in the menu (not on the
      // filter chips or "clear all", which share the bar).
      const el = document.activeElement;
      if (el !== inputRef.current && !document.getElementById(menuId)?.contains(el)) close();
    });
  };

  // ↓ / ↑ move through the menu options; Escape closes and returns to the field.
  const handleMenuKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      close();
      quietFocusRef.current = true;
      inputRef.current?.focus();
      quietFocusRef.current = false;
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const options = () =>
      Array.from(containerRef.current?.querySelectorAll<HTMLElement>('[data-filter-option]') ?? []);
    if (!isOpen) {
      // Open, then go to the first option once it is drawn.
      setIsOpen(true);
      requestAnimationFrame(() => options()[0]?.focus());
      return;
    }
    const list = options();
    if (list.length === 0) return;
    const index = list.indexOf(document.activeElement as HTMLElement);
    const next =
      index === -1
        ? e.key === 'ArrowDown' ? 0 : list.length - 1
        : (index + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[next].focus();
  };

  const navigateTo = (lvl: DropdownLevel) => {
    setLevel(lvl);
    setSearchText('');
    inputRef.current?.focus();
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setSearchText(val);
    setIsOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Backspace on an empty field goes back a level, then removes the last filter.
    if (e.key === 'Backspace' && searchText === '') {
      if (level !== 'root') {
        navigateTo('root');
      } else if (activeFilters.length > 0) {
        onFiltersChange(activeFilters.slice(0, -1));
      }
    }
  };

  const toggleFilter = (filter: ActiveFilter) => {
    const exists = activeFilters.some(f => f.type === filter.type && f.value === filter.value);
    if (exists) {
      onFiltersChange(activeFilters.filter(f => !(f.type === filter.type && f.value === filter.value)));
    } else {
      onFiltersChange([...activeFilters, filter]);
    }
  };

  const removeFilter = (filter: ActiveFilter, e: React.MouseEvent) => {
    e.stopPropagation();
    onFiltersChange(activeFilters.filter(f => !(f.type === filter.type && f.value === filter.value)));
  };

  const filteredDoctors = doctors.filter(d =>
    d.name.toLowerCase().includes(searchText.toLowerCase())
  );

  const rootOptions = [
    { key: 'doctor' as const, label: t('calendar.filter.typeDoctor') },
    { key: 'assignment' as const, label: t('calendar.filter.typeAssignment') },
  ].filter(o => searchText === '' || o.label.toLowerCase().includes(searchText.toLowerCase()));

  return (
    <div ref={containerRef} className="relative w-full" onBlur={handleBlur} onKeyDown={handleMenuKeys}>

      {/* Search bar */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-1 px-2.5 py-1 min-h-9 rounded-md border bg-card text-sm cursor-text transition-colors",
          isOpen ? "border-ring ring-1 ring-ring" : "border-input hover:border-muted-foreground/50"
        )}
        onClick={openRoot}
      >
        <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0 mr-0.5" />

        {/* Active filter chips */}
        {activeFilters.map(filter => {
          const chipClass =
            filter.type === 'assignment' ? CHIP_CLASS[filter.value as keyof typeof CHIP_CLASS] : undefined;
          return (
            <Badge
              key={`${filter.type}-${filter.value}`}
              variant="outline"
              className={cn("gap-0.5 pr-0.5 h-5 text-xs font-normal cursor-default shrink-0", chipClass)}
            >
              <span>
                {filter.type === 'doctor'
                  ? `${t('calendar.filter.typeDoctor').toLowerCase()}:${filter.label}`
                  : `${t('calendar.filter.prefix.assignment')}:${filter.label}`}
              </span>
              <button
                type="button"
                onClick={e => removeFilter(filter, e)}
                aria-label={t('calendar.filter.remove', { filter: filter.label })}
                className="ml-0.5 rounded-full opacity-60 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                <X className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            </Badge>
          );
        })}

        {/* Text input for optional search/filter */}
        <input
          ref={inputRef}
          value={searchText}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (!quietFocusRef.current) setIsOpen(true);
          }}
          onClick={e => e.stopPropagation()}
          placeholder={activeFilters.length === 0 ? t('calendar.filter.addFilter') : ''}
          aria-label={t('calendar.filter.addFilter')}
          aria-expanded={isOpen}
          role="combobox"
          aria-controls={menuId}
          autoComplete="off"
          className="flex-1 min-w-[80px] outline-none bg-transparent text-sm placeholder:text-muted-foreground"
        />

        {/* Clear all */}
        {activeFilters.length > 0 && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onFiltersChange([]); }}
            className="text-muted-foreground hover:text-foreground transition-colors ml-1 shrink-0"
            aria-label={t('calendar.filter.clearAll')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Dropdown — stopPropagation prevents container onClick from resetting level */}
      {isOpen && (
        <div
          id={menuId}
          className="absolute top-full left-0 z-50 mt-1 min-w-[220px] rounded-md border bg-popover shadow-md text-popover-foreground"
          onClick={e => e.stopPropagation()}
          onMouseDown={e => {
            e.stopPropagation();
            // A click on the menu's padding must not take the focus away (and close it).
            if (!(e.target as HTMLElement).closest('button, input')) e.preventDefault();
          }}
        >
          {/* Root level */}
          {level === 'root' && (
            <div className="py-1">
              {rootOptions.length === 0 ? (
                <p className="px-3 py-2 text-xs text-muted-foreground">{t('calendar.filter.addFilter')}</p>
              ) : (
                rootOptions.map(option => (
                  <button
                    type="button"
                    tabIndex={-1}
                    data-filter-option
                    key={option.key}
                    className="flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-muted transition-colors"
                    onClick={() => navigateTo(option.key === 'doctor' ? 'doctor' : 'assignment')}
                  >
                    <span>{option.label}</span>
                    <ChevronLeft className="h-3.5 w-3.5 rotate-180 text-muted-foreground" />
                  </button>
                ))
              )}
            </div>
          )}

          {/* Doctor level */}
          {level === 'doctor' && (
            <div>
              <button
                type="button"
                tabIndex={-1}
                className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-xs text-muted-foreground border-b hover:bg-muted transition-colors"
                onClick={() => navigateTo('root')}
              >
                <ChevronLeft className="h-3 w-3" />
                {t('calendar.filter.back')}
              </button>
              {/* Search input inside dropdown */}
              <div className="px-2 py-1.5 border-b">
                <input
                  autoFocus
                  value={searchText}
                  onChange={e => setSearchText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Backspace' && searchText === '') navigateTo('root');
                  }}
                  placeholder={t('calendar.filter.searchDoctors')}
                  aria-label={t('calendar.filter.searchDoctors')}
                  className="w-full text-xs outline-none bg-transparent placeholder:text-muted-foreground"
                />
              </div>
              <div className="overflow-y-auto max-h-52">
                <div className="py-1">
                  {filteredDoctors.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">{t('calendar.daySelector.noResults')}</p>
                  ) : (
                    filteredDoctors.map(doc => {
                      const checked = activeFilters.some(f => f.type === 'doctor' && f.value === doc.id);
                      return (
                        <button
                          type="button"
                          tabIndex={-1}
                          data-filter-option
                          key={doc.id}
                          className={cn(
                            "flex w-full items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-muted transition-colors",
                            checked && "bg-muted/50"
                          )}
                          aria-pressed={checked}
                          onClick={() => toggleFilter({ type: 'doctor', value: doc.id, label: doc.name })}
                        >
                          <CheckMark checked={checked} />
                          <span className="truncate">{doc.name}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Assignment type level */}
          {level === 'assignment' && (
            <div>
              <button
                type="button"
                tabIndex={-1}
                className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-xs text-muted-foreground border-b hover:bg-muted transition-colors"
                onClick={() => navigateTo('root')}
              >
                <ChevronLeft className="h-3 w-3" />
                {t('calendar.filter.back')}
              </button>
              <div className="py-1">
                {ASSIGNMENT_OPTIONS.map(({ value, labelKey, Icon }) => {
                  const label = t(labelKey);
                  const checked = activeFilters.some(f => f.type === 'assignment' && f.value === value);
                  return (
                    <button
                      type="button"
                      tabIndex={-1}
                      data-filter-option
                      key={value}
                      className={cn(
                        "flex w-full items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-muted transition-colors",
                        checked && "bg-muted/50"
                      )}
                      aria-pressed={checked}
                      onClick={() => toggleFilter({ type: 'assignment', value, label })}
                    >
                      <CheckMark checked={checked} />
                      <span className="flex items-center gap-1.5">
                        <Icon className="h-3 w-3" aria-hidden="true" />
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
