import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { currentTheme, toggleTheme, type Theme } from '@/lib/theme'

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(currentTheme)
  const nextLabel = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={nextLabel}
      title={nextLabel}
      onClick={() => setTheme(toggleTheme())}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
    </Button>
  )
}
