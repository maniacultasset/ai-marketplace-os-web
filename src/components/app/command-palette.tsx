import { useNavigate } from '@tanstack/react-router'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command'
import { CONCEPT_ICON } from '@/components/la/concept-icons'
import { logout, switchTenant, useMe } from '@/lib/auth'
import { useNavItems } from '@/lib/nav'
import { isShortcut } from '@/lib/shortcut'
import { NavIcon } from './nav-icon'

const Ctx = createContext<{ open: boolean; setOpen: (v: boolean) => void } | null>(null)

export function useCommandPalette() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useCommandPalette outside CommandPaletteProvider')
  return ctx
}

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isShortcut(e, 'k')) {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const value = useMemo(() => ({ open, setOpen }), [open])
  return (
    <Ctx.Provider value={value}>
      {children}
      <CommandPalette open={open} setOpen={setOpen} />
    </Ctx.Provider>
  )
}

function CommandPalette({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const navigate = useNavigate()
  const items = useNavItems()
  const { data: me } = useMe()
  const run = useCallback(
    (fn: () => void) => {
      setOpen(false)
      fn()
    },
    [setOpen],
  )
  const otherTenants = me ? me.memberships.filter((m) => m.tenant_id !== me.tenant_id) : []

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Command palette" description="Jump to a page or run a command">
      <CommandInput placeholder="Go to page or run a command…" />
      <CommandList>
        <CommandEmpty>No matches.</CommandEmpty>
        <CommandGroup heading="Go to">
          {items.map((item) => (
            <CommandItem
              key={item.id}
              value={`${item.label} ${item.keywords?.join(' ') ?? ''}`}
              onSelect={() => run(() => void navigate({ to: item.to }))}
            >
              <NavIcon icon={item.icon} size={16} />
              {item.label}
              <span className="ml-2 truncate text-xs text-muted-foreground">{item.description}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        {otherTenants.length ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Switch brand">
              {otherTenants.map((m) => (
                <CommandItem
                  key={m.tenant_id}
                  value={`switch brand ${m.tenant_name}`}
                  onSelect={() =>
                    run(() => void switchTenant(m.tenant_id).then(() => navigate({ to: '/home' }), () => undefined))
                  }
                >
                  <NavIcon icon="store" size={16} />
                  {m.tenant_name}
                  <CommandShortcut>{m.role}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}
        <CommandSeparator />
        <CommandGroup heading="Session">
          <CommandItem value="sign out log out" onSelect={() => run(() => void logout())}>
            <NavIcon icon={CONCEPT_ICON.logOut} size={16} /> Sign out
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
