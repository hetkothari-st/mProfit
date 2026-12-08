import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { NavLink } from 'react-router-dom';
import { preloadOnIntent } from '@/lib/routePreload';
import { Eye, EyeOff, GripVertical, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { AssetSectionPref } from '@everypaisa/shared';

interface NavItem {
  label: string;
  to: string;
  icon: React.ElementType;
}

interface Props {
  item: NavItem;
  pref: AssetSectionPref;
  isEditing: boolean;
  collapsed: boolean;
  onToggleVisibility: (key: string) => void;
  /** Only for optional sections (bonds, crypto…): takes it off the sidebar. */
  onRemove?: (key: string) => void;
  /** Nothing recorded in this class yet: shown lighter, still clickable. */
  dimmed?: boolean;
}

export function SortableAssetClassItem({ item, pref, isEditing, collapsed, onToggleVisibility, onRemove, dimmed = false }: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.to,
    disabled: !isEditing,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn('flex items-center', collapsed && 'justify-center')}
    >
      {isEditing && !collapsed && (
        <button
          type="button"
          className="flex-shrink-0 p-1 text-sidebar-foreground/25 hover:text-sidebar-foreground/50 cursor-grab active:cursor-grabbing focus:outline-none"
          aria-label="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-3.5 w-3.5" strokeWidth={1.5} />
        </button>
      )}

      <NavLink
        to={item.to}
        {...preloadOnIntent(item.to)}
        className={({ isActive }) =>
          cn(
            'group/nav nav-rail relative transition-all text-sidebar-foreground/80 hover:text-sidebar-accent-foreground',
            collapsed
              ? cn(
                  'flex items-center justify-center h-10 w-10 rounded-lg',
                  isActive && !isEditing
                    ? 'bg-accent/15 ring-1 ring-accent/40 text-accent'
                    : 'hover:bg-sidebar-accent/70',
                  isEditing && !pref.visible && 'opacity-40',
                  dimmed && !isActive && !isEditing && 'opacity-50',
                )
              : cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-[14px] flex-1 min-w-0',
                  'hover:bg-sidebar-accent/70',
                  isActive && !isEditing && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
                  isEditing && !pref.visible && 'opacity-40',
                  dimmed && !isActive && !isEditing && 'opacity-50',
                ),
          )
        }
        title={collapsed ? item.label : undefined}
        end={item.to === '/dashboard'}
        onClick={isEditing ? (e) => e.preventDefault() : undefined}
      >
        {({ isActive }) => (
          <>
            {isActive && !collapsed && !isEditing && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-accent"
              />
            )}
            <item.icon
              className={cn(
                'shrink-0 transition-colors',
                collapsed ? 'h-[19px] w-[19px]' : 'h-[18px] w-[18px]',
                isActive && !isEditing
                  ? 'text-accent'
                  : 'text-sidebar-foreground/60 group-hover/nav:text-sidebar-accent-foreground',
              )}
              strokeWidth={1.7}
            />
            {!collapsed && (
              <span className={cn('truncate', isEditing && !pref.visible && 'line-through')}>
                {item.label}
              </span>
            )}
          </>
        )}
      </NavLink>

      {isEditing && !collapsed && (
        <button
          type="button"
          className="flex-shrink-0 p-1 text-sidebar-foreground/25 hover:text-sidebar-foreground/50 focus:outline-none"
          aria-label={pref.visible ? 'Hide section' : 'Show section'}
          onClick={() => onToggleVisibility(item.to)}
        >
          {pref.visible ? (
            <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
          ) : (
            <EyeOff className="h-3.5 w-3.5" strokeWidth={1.5} />
          )}
        </button>
      )}

      {isEditing && !collapsed && onRemove && (
        <button
          type="button"
          className="flex-shrink-0 p-1 text-sidebar-foreground/25 hover:text-red-400 focus:outline-none"
          aria-label={`Remove ${item.label}`}
          title={`Remove ${item.label} from the sidebar`}
          onClick={() => onRemove(item.to)}
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.5} />
        </button>
      )}
    </li>
  );
}
