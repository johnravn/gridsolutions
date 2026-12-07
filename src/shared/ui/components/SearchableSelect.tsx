// src/shared/ui/components/SearchableSelect.tsx
import * as React from 'react'
import { createPortal } from 'react-dom'
import { Box, Spinner, Text, TextField, Theme } from '@radix-ui/themes'
import { fuzzySearch } from '@shared/lib/generalFunctions'
import { HighlightedText } from './HighlightedText'

export { HighlightedText }

export type SearchableSelectOption = {
  value: string
  label: string
  description?: string
  /** Extra text used only for fuzzy ranking (nicknames, brand, etc.). */
  keywords?: string
}

export type SearchableSelectRenderContext = {
  query: string
  highlighted: boolean
}

type DropdownPosition = {
  top: number
  left: number
  width: number
}

type Props = {
  options: Array<SearchableSelectOption>
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  emptyMessage?: string
  'data-testid'?: string
  /** Restrict dropdown width; defaults to matching input. Use e.g. 260 for natural width. */
  dropdownMaxWidth?: number
  dropdownMaxHeight?: number
  /** When true, dropdown width always matches the input (ignores dropdownMaxWidth). */
  dropdownMatchTriggerWidth?: boolean
  style?: React.CSSProperties
  /** When false, options are shown as-is (e.g. server pre-filtered). Default true. */
  filterLocally?: boolean
  onInputChange?: (value: string) => void
  onOpenChange?: (open: boolean) => void
  loading?: boolean
  /** When set, show inline failure instead of empty results. */
  error?: string | boolean
  /**
   * Optional match count shown when the dropdown is open.
   * Pass explicitly, or omit to auto-count filtered options when open.
   */
  resultCount?: number | boolean
  size?: '1' | '2' | '3'
  /** After picking an option, clear the input instead of showing the label (search-to-add). */
  clearOnSelect?: boolean
  /**
   * When true, typed text that does not match an option is kept as the value
   * (committed on blur / Enter). Option `value` should equal the display text
   * when using this for free-text fields.
   */
  allowCustomValue?: boolean
  renderOption?: (
    option: SearchableSelectOption,
    ctx: SearchableSelectRenderContext,
  ) => React.ReactNode
}

export const SEARCHABLE_SELECT_DROPDOWN_SELECTOR =
  '[data-searchable-select-dropdown]'

/** Use on Dialog.Content onPointerDownOutside / onInteractOutside. */
export function preventDialogCloseOnSearchableSelect(e: {
  preventDefault: () => void
  target: EventTarget | null
  detail?: { originalEvent?: Event }
}) {
  const el = (e.detail?.originalEvent?.target ?? e.target) as HTMLElement | null
  if (el?.closest(SEARCHABLE_SELECT_DROPDOWN_SELECTOR)) {
    e.preventDefault()
  }
}

function useFixedDropdownPosition(
  inputRef: React.RefObject<HTMLInputElement | null>,
  open: boolean,
) {
  const [position, setPosition] = React.useState<DropdownPosition | null>(null)

  React.useLayoutEffect(() => {
    if (!open || !inputRef.current) {
      setPosition(null)
      return
    }

    const update = () => {
      const el = inputRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      setPosition({
        top: rect.bottom + 4,
        left: rect.left,
        width: rect.width,
      })
    }

    update()
    const raf = requestAnimationFrame(update)

    const onLayoutChange = () => update()
    window.addEventListener('scroll', onLayoutChange, true)
    window.addEventListener('resize', onLayoutChange)
    const vv = window.visualViewport
    vv?.addEventListener('resize', onLayoutChange)
    vv?.addEventListener('scroll', onLayoutChange)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onLayoutChange, true)
      window.removeEventListener('resize', onLayoutChange)
      vv?.removeEventListener('resize', onLayoutChange)
      vv?.removeEventListener('scroll', onLayoutChange)
    }
  }, [open, inputRef])

  return position
}

function portalAppearance(): 'light' | 'dark' {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

/** Includes disabled controls so we can wait for the intended next field. */
const FIELD_SELECTOR = [
  'a[href]',
  'button',
  'textarea',
  'input:not([type="hidden"])',
  'select',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const FOCUS_NEXT_WAIT_MS = 3000
const FOCUS_NEXT_POLL_MS = 50

function isDisplayed(el: HTMLElement) {
  if (el.closest('[hidden], [aria-hidden="true"]')) return false
  const style = window.getComputedStyle(el)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

function isEnabledFocusable(el: HTMLElement) {
  if (!isDisplayed(el)) return false
  if (el.getAttribute('aria-disabled') === 'true') return false
  if ((el as HTMLInputElement).disabled) return false
  return true
}

function focusElement(el: HTMLElement) {
  el.focus()
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.select()
  }
}

function listFields(root: ParentNode) {
  return Array.from(root.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(
    isDisplayed,
  )
}

/**
 * Move focus to the next control in the nearest dialog (or document).
 * If that control is temporarily disabled (e.g. Main contact while contacts
 * load), wait briefly for it to become enabled before falling back.
 */
function focusNextFocusable(from: HTMLElement) {
  const root = from.closest('[role="dialog"]') ?? document.body
  const fields = listFields(root)
  const fromIndex = fields.indexOf(from)
  if (fromIndex < 0) {
    from.blur()
    return
  }

  const targetIndex = fromIndex + 1
  if (targetIndex >= fields.length) {
    from.blur()
    return
  }

  const intendedNow = fields[targetIndex]
  if (isEnabledFocusable(intendedNow)) {
    focusElement(intendedNow)
    return
  }

  let settled = false
  let pollTimer: ReturnType<typeof setTimeout> | undefined

  const cleanup = () => {
    observer.disconnect()
    if (pollTimer !== undefined) clearTimeout(pollTimer)
    clearTimeout(timeoutTimer)
  }

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    cleanup()
    action()
  }

  const tryFocusIntended = () => {
    const current = listFields(root)
    if (targetIndex >= current.length) return false
    const intended = current[targetIndex]
    if (isEnabledFocusable(intended)) {
      settle(() => focusElement(intended))
      return true
    }
    return false
  }

  const finishWithFallback = () => {
    settle(() => {
      const current = listFields(root)
      const stillFrom = current.indexOf(from)
      const start = stillFrom >= 0 ? stillFrom + 1 : targetIndex
      const nextEnabled = current.slice(start).find(isEnabledFocusable)
      if (nextEnabled) focusElement(nextEnabled)
      else from.blur()
    })
  }

  const observer = new MutationObserver(() => {
    tryFocusIntended()
  })

  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['disabled', 'aria-disabled'],
  })

  const poll = () => {
    if (settled || tryFocusIntended()) return
    pollTimer = setTimeout(poll, FOCUS_NEXT_POLL_MS)
  }

  const timeoutTimer = setTimeout(finishWithFallback, FOCUS_NEXT_WAIT_MS)
  pollTimer = setTimeout(poll, FOCUS_NEXT_POLL_MS)
}

function setOpenState(
  open: boolean,
  setOpen: React.Dispatch<React.SetStateAction<boolean>>,
  onOpenChange?: (open: boolean) => void,
) {
  setOpen(open)
  onOpenChange?.(open)
}

export function SearchableSelect({
  options,
  value,
  onValueChange,
  placeholder = 'Search…',
  disabled,
  emptyMessage = 'No results',
  'data-testid': dataTestId,
  dropdownMaxWidth = 320,
  dropdownMaxHeight = 160,
  dropdownMatchTriggerWidth = false,
  style,
  filterLocally = true,
  onInputChange,
  onOpenChange,
  loading,
  error,
  resultCount,
  size,
  clearOnSelect = false,
  allowCustomValue = false,
  renderOption,
}: Props) {
  const [inputValue, setInputValue] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const [highlightedIndex, setHighlightedIndex] = React.useState<number | null>(
    null,
  )
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const selectingRef = React.useRef(false)

  const fixedPosition = useFixedDropdownPosition(inputRef, open)

  const selectedOption = React.useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  )

  const customDisplay =
    allowCustomValue && value && !selectedOption ? value : ''

  const displayValue =
    open || clearOnSelect
      ? inputValue
      : (selectedOption?.label ?? (customDisplay || inputValue))

  const filteredOptions = React.useMemo(() => {
    if (!filterLocally || !inputValue.trim()) return options
    return fuzzySearch(
      options,
      inputValue.trim(),
      [(o) => o.label, (o) => o.description ?? '', (o) => o.keywords ?? ''],
      0.25,
    )
  }, [options, inputValue, filterLocally])

  React.useEffect(() => {
    if (clearOnSelect) return
    if (value && selectedOption) {
      setInputValue(selectedOption.label)
    } else if (allowCustomValue && value) {
      setInputValue(value)
    } else if (!open) {
      setInputValue('')
    }
  }, [value, selectedOption, open, clearOnSelect, allowCustomValue])

  React.useEffect(() => {
    setHighlightedIndex(null)
  }, [filteredOptions])

  React.useEffect(() => {
    if (!open) {
      setHighlightedIndex(null)
    }
  }, [open])

  React.useEffect(() => {
    if (highlightedIndex === null || !listRef.current) return
    const optionEl = listRef.current.querySelector(
      `[data-searchable-select-option-index="${highlightedIndex}"]`,
    )
    if (typeof optionEl?.scrollIntoView === 'function') {
      optionEl.scrollIntoView({ block: 'nearest' })
    }
  }, [highlightedIndex])

  const commitCustomValue = (raw: string) => {
    const next = raw.trim()
    if (next === value) {
      setInputValue(next)
      return
    }
    onValueChange(next)
    setInputValue(next)
  }

  const handleFocus = () => {
    setOpenState(true, setOpen, onOpenChange)
    if (clearOnSelect) {
      onInputChange?.(inputValue)
      return
    }
    if (value && selectedOption) {
      setInputValue(selectedOption.label)
      setTimeout(() => inputRef.current?.select(), 0)
    } else if (allowCustomValue && value) {
      setInputValue(value)
      setTimeout(() => inputRef.current?.select(), 0)
    }
  }

  const handleBlur = () => {
    setTimeout(() => {
      if (selectingRef.current) {
        selectingRef.current = false
        return
      }
      setOpenState(false, setOpen, onOpenChange)
      if (clearOnSelect) return
      if (allowCustomValue) {
        commitCustomValue(inputValue)
        return
      }
      if (value && selectedOption) {
        setInputValue(selectedOption.label)
      } else {
        setInputValue('')
      }
    }, 200)
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value
    setInputValue(v)
    setOpenState(true, setOpen, onOpenChange)
    onInputChange?.(v)
  }

  const handleSelect = (
    option: SearchableSelectOption,
    { advanceFocus = false }: { advanceFocus?: boolean } = {},
  ) => {
    selectingRef.current = true
    onValueChange(option.value)
    if (clearOnSelect) {
      setInputValue('')
      onInputChange?.('')
    } else {
      setInputValue(option.label)
    }
    setOpenState(false, setOpen, onOpenChange)
    const current = inputRef.current
    if (clearOnSelect) {
      window.setTimeout(() => {
        selectingRef.current = false
        current?.focus()
      }, 0)
      return
    }
    if (advanceFocus && current) {
      // Defer so the dropdown unmounts and React can re-enable downstream fields.
      requestAnimationFrame(() => focusNextFocusable(current))
    } else {
      current?.blur()
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpenState(false, setOpen, onOpenChange)
      inputRef.current?.blur()
      return
    }

    if (e.key === 'Enter' && allowCustomValue && highlightedIndex === null) {
      e.preventDefault()
      commitCustomValue(inputValue)
      setOpenState(false, setOpen, onOpenChange)
      inputRef.current?.blur()
      return
    }

    if (loading || filteredOptions.length === 0) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpenState(true, setOpen, onOpenChange)
      setHighlightedIndex((prev) => {
        if (prev === null) return 0
        return Math.min(prev + 1, filteredOptions.length - 1)
      })
      return
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setOpenState(true, setOpen, onOpenChange)
      setHighlightedIndex((prev) => {
        if (prev === null) return filteredOptions.length - 1
        return Math.max(prev - 1, 0)
      })
      return
    }

    if (e.key === 'Enter' && highlightedIndex !== null) {
      e.preventDefault()
      handleSelect(filteredOptions[highlightedIndex], { advanceFocus: true })
    }
  }

  const errorMessage =
    error === true
      ? 'Search failed'
      : typeof error === 'string' && error.trim()
        ? error
        : null

  const showResultCount =
    resultCount === true
      ? filteredOptions.length
      : typeof resultCount === 'number'
        ? resultCount
        : null

  const showDropdown =
    open &&
    !!fixedPosition &&
    (loading ||
      !!errorMessage ||
      filteredOptions.length > 0 ||
      inputValue.trim().length > 0 ||
      !clearOnSelect)

  const dropdownEl =
    showDropdown && fixedPosition ? (
      <Theme appearance={portalAppearance()} hasBackground={false}>
        <Box
          ref={listRef}
          data-searchable-select-dropdown
          onPointerDownCapture={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          style={{
            position: 'fixed',
            top: fixedPosition.top,
            left: fixedPosition.left,
            width: dropdownMatchTriggerWidth
              ? fixedPosition.width
              : Math.min(fixedPosition.width, dropdownMaxWidth),
            zIndex: 2147483647,
            pointerEvents: 'auto',
            backgroundColor: 'var(--color-panel-solid)',
            border: '1px solid var(--gray-a6)',
            borderRadius: 'var(--radius-3)',
            boxShadow: 'var(--shadow-4)',
            maxHeight: dropdownMaxHeight,
            overflowY: 'auto',
            fontFamily: 'inherit',
          }}
        >
          {errorMessage ? (
            <Box px="2" py="1">
              <Text size="2" color="red">
                {errorMessage}
              </Text>
            </Box>
          ) : loading ? (
            <Box px="2" py="1">
              <Text size="2" color="gray">
                Searching…
              </Text>
            </Box>
          ) : filteredOptions.length === 0 ? (
            <Box px="2" py="1">
              <Text size="2" color="gray">
                {emptyMessage}
              </Text>
            </Box>
          ) : (
            <>
              {showResultCount != null && (
                <Box px="2" pt="1" pb="0">
                  <Text size="1" color="gray">
                    {showResultCount} match
                    {showResultCount !== 1 ? 'es' : ''}
                  </Text>
                </Box>
              )}
              {filteredOptions.map((option, index) => (
                <Box
                  key={option.value || '__empty__'}
                  data-searchable-select-option
                  data-searchable-select-option-index={index}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    selectingRef.current = true
                    handleSelect(option)
                  }}
                  px="2"
                  py={renderOption ? '2' : '1'}
                  style={{
                    cursor: 'pointer',
                    borderRadius: 'var(--radius-2)',
                    backgroundColor:
                      index === highlightedIndex
                        ? 'var(--gray-a3)'
                        : 'transparent',
                  }}
                  onMouseEnter={() => setHighlightedIndex(index)}
                >
                  {renderOption ? (
                    renderOption(option, {
                      query: inputValue,
                      highlighted: index === highlightedIndex,
                    })
                  ) : (
                    <>
                      <Text as="div" size="2" truncate>
                        <HighlightedText
                          text={option.label}
                          query={inputValue}
                        />
                      </Text>
                      {option.description && (
                        <Text as="div" size="1" color="gray" truncate>
                          <HighlightedText
                            text={option.description}
                            query={inputValue}
                          />
                        </Text>
                      )}
                    </>
                  )}
                </Box>
              ))}
            </>
          )}
        </Box>
      </Theme>
    ) : null

  return (
    <Box
      style={{
        position: 'relative',
        width: '100%',
        maxWidth: style?.maxWidth ?? 320,
        ...style,
      }}
    >
      <TextField.Root
        ref={inputRef}
        value={displayValue}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        placeholder={placeholder}
        size={size}
        data-testid={dataTestId}
      >
        {loading && (
          <TextField.Slot side="right">
            <Spinner size="1" />
          </TextField.Slot>
        )}
      </TextField.Root>
      {dropdownEl && createPortal(dropdownEl, document.body)}
    </Box>
  )
}
