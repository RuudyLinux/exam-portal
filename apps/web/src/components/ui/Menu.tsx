import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export type MenuEntry = MenuAction | 'separator';

export function Menu({
  trigger,
  items,
  header,
  align = 'end',
}: {
  /** Must be a single focusable element (usually a Button). */
  trigger: ReactNode;
  items: MenuEntry[];
  header?: ReactNode;
  align?: 'start' | 'end';
}) {
  return (
    <RadixMenu.Root modal={false}>
      <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align={align}
          sideOffset={6}
          className="bg-surface border-border shadow-pop rounded-card z-50 min-w-48 border p-1.5"
        >
          {header ? <div className="px-2.5 py-2">{header}</div> : null}
          {items.map((item, i) =>
            item === 'separator' ? (
              <RadixMenu.Separator key={`sep-${i}`} className="bg-border my-1 h-px" />
            ) : (
              <RadixMenu.Item
                key={item.label}
                disabled={item.disabled}
                onSelect={item.onSelect}
                className={cn(
                  'rounded-control flex cursor-pointer items-center gap-2.5 px-2.5 py-2 text-sm outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50',
                  item.danger
                    ? 'text-danger data-[highlighted]:bg-danger-subtle'
                    : 'text-ink data-[highlighted]:bg-surface-sunken',
                )}
              >
                {item.icon}
                {item.label}
              </RadixMenu.Item>
            ),
          )}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}
