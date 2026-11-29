import { Box, Card } from '@radix-ui/themes'
import type * as React from 'react'

/** Constrained height so VirtualIndexTable gets a scroll parent on Reporting. */
export const REPORT_TABLE_HEIGHT =
  'min(560px, max(280px, calc(100svh - 320px)))'

export function ReportTableShell({
  children,
  header,
  fillAvailable = false,
}: {
  children: React.ReactNode
  header?: React.ReactNode
  /**
   * Grow to fill a flex parent (inner scroll) instead of the capped
   * REPORT_TABLE_HEIGHT. Used by Conta invoices so the list uses the tab.
   */
  fillAvailable?: boolean
}) {
  return (
    <Card
      size="3"
      style={{
        height: fillAvailable ? undefined : REPORT_TABLE_HEIGHT,
        flex: fillAvailable ? '1 1 auto' : undefined,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 280,
        overflow: 'hidden',
      }}
    >
      {header ? <Box mb="2">{header}</Box> : null}
      <Box style={{ flex: 1, minHeight: 0, minWidth: 0 }}>{children}</Box>
    </Card>
  )
}
