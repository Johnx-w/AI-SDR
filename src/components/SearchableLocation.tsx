import { useCallback, useEffect, useState, type RefObject } from 'react';
import Select, { createFilter, type Theme } from 'react-select';
import './SearchableLocation.css';
export type LocationOption = { value: string; label: string; keywords?: string };
const filterOption = createFilter<LocationOption>({
  stringify: ({ data }) => [data.label, data.value, data.keywords].filter(Boolean).join(' '),
});
type LocationProps = {
  label: string;
  selectedPrefix?: string;
  id: string;
  options: readonly LocationOption[];
  disabled?: boolean;
  placeholder?: string;
  menuBoundary?: RefObject<HTMLElement | null>;
} & (
  | { multiple?: false; value: string; onChange: (value: string) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void }
);

export function SearchableLocation(props: LocationProps) {
  const { id, label, options, disabled, menuBoundary } = props;
  const [menu, setMenu] = useState<{ placement: 'top' | 'bottom'; height: number }>();
  const menuOpen = !!menu;
  const measureMenu = useCallback(() => {
    const control = document.getElementById(id)?.closest('.geo__control')?.getBoundingClientRect();
    const bounds = menuBoundary?.current?.getBoundingClientRect();
    if (!control || !bounds) return;
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    // Leave room for the menu's gutter and shadow inside the scroll container.
    const above = control.top - Math.max(bounds.top, viewportTop) - 10;
    const below = Math.min(bounds.bottom, viewportBottom) - control.bottom - 10;
    const placement = below < 128 && above > below ? 'top' : 'bottom';
    const height = Math.floor(Math.max(0, Math.min(300, placement === 'top' ? above : below)));
    setMenu((previous) =>
      previous?.placement === placement && previous.height === height
        ? previous
        : { placement, height },
    );
  }, [id, menuBoundary]);

  useEffect(() => {
    const boundary = menuBoundary?.current;
    if (!menuOpen || !boundary) return;
    const observer = new ResizeObserver(measureMenu);
    observer.observe(boundary);
    const viewport = window.visualViewport;
    boundary.addEventListener('scroll', measureMenu);
    window.addEventListener('resize', measureMenu);
    viewport?.addEventListener('resize', measureMenu);
    viewport?.addEventListener('scroll', measureMenu);
    return () => {
      observer.disconnect();
      boundary.removeEventListener('scroll', measureMenu);
      window.removeEventListener('resize', measureMenu);
      viewport?.removeEventListener('resize', measureMenu);
      viewport?.removeEventListener('scroll', measureMenu);
    };
  }, [measureMenu, menuBoundary, menuOpen]);

  const shared = {
    instanceId: id,
    inputId: id,
    'aria-label': label,
    className: 'location-select',
    classNamePrefix: 'geo',
    isDisabled: disabled,
    options,
    filterOption,
    formatOptionLabel: (option: LocationOption, { context }: { context: string }) =>
      props.selectedPrefix && option.value && context === 'value'
        ? `${props.selectedPrefix} · ${option.label}`
        : option.label,
    noOptionsMessage: () => '没有匹配的选项',
    menuPlacement: menu?.placement ?? ('auto' as const),
    theme: (theme: Theme) => ({
      ...theme,
      colors: {
        ...theme.colors,
        primary: 'var(--color-primary)',
        primary25: 'var(--color-primary-soft)',
      },
    }),
  };
  if (props.multiple) {
    return (
      <Select<LocationOption, true>
        {...shared}
        isMulti
        placeholder={props.placeholder ?? '全部市场'}
        value={props.value.map(
          (value) => options.find((item) => item.value === value) || { value, label: value },
        )}
        onChange={(selected) => props.onChange(selected.map((item) => item.value))}
      />
    );
  }
  return (
    <Select<LocationOption, false>
      {...shared}
      {...(menuBoundary && {
        onMenuOpen: measureMenu,
        onMenuClose: () => setMenu(undefined),
        menuShouldScrollIntoView: false,
        ...(menu && {
          maxMenuHeight: menu.height,
          styles: {
            menu: (base) => ({
              ...base,
              top: menu.placement === 'bottom' ? '100%' : 'auto',
              bottom: menu.placement === 'top' ? '100%' : 'auto',
            }),
            menuList: (base) => ({
              ...base,
              maxHeight: menu.height,
              overscrollBehavior: 'contain',
            }),
          },
        }),
      })}
      placeholder={'请选择' + label}
      value={options.find((item) => item.value === props.value) || null}
      onChange={(option) => option && props.onChange(option.value)}
    />
  );
}
