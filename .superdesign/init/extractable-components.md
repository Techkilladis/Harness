# Extractable components

## Dock
- Source: `src/renderer/components/Dock.tsx`
- Category: layout
- Description: Holds one or two agent panels
- Extractable props: side, hidden
- Hardcoded: icons, labels, classes

## Tray
- Source: `src/renderer/components/Tray.tsx`
- Category: layout
- Description: Minimized sessions with status
- Extractable props: sessions
- Hardcoded: icons, labels, classes

## PermissionCard
- Source: `src/renderer/components/PermissionCard.tsx`
- Category: basic
- Description: Approve or deny a request
- Extractable props: title, command
- Hardcoded: icons, labels, classes

## ToolGroup
- Source: `src/renderer/components/ToolGroup.tsx`
- Category: basic
- Description: Collapsed group of tool calls
- Extractable props: open
- Hardcoded: icons, labels, classes

## DiffBlock
- Source: `src/renderer/components/DiffBlock.tsx`
- Category: basic
- Description: Read-only diff
- Extractable props: open
- Hardcoded: icons, labels, classes
