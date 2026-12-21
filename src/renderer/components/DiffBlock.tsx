import type { FileDiff } from '../../shared/event-log'

function lineClass(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'diff-line add'
  if (line.startsWith('-') && !line.startsWith('---')) return 'diff-line del'
  if (line.startsWith('@@')) return 'diff-line hunk'
  return 'diff-line'
}

/**
 * Read-only collapsible "Changed files (n)" block showing per-file unified diffs for a turn. Opening it counts as
 * reviewing the turn's changes (`onReview`).
 */
export function DiffBlock({ files, onReview }: { files: FileDiff[]; onReview?: () => void }) {
  const totalAdded = files.reduce((sum, file) => sum + file.added, 0)
  const totalDeleted = files.reduce((sum, file) => sum + file.deleted, 0)

  return (
    <details className="diff-block" onToggle={(event) => event.currentTarget.open && onReview?.()}>
      <summary>
        <span>Changed files ({files.length})</span>
        <span className="diff-stats">
          <span className="diff-add-stat">+{totalAdded}</span>{' '}
          <span className="diff-del-stat">−{totalDeleted}</span>
        </span>
      </summary>
      <div className="diff-files">
        {files.map((file) => (
          <details key={file.path} className="diff-file">
            <summary>
              <code className="diff-path">{file.path}</code>
              <span className="diff-stats">
                <span className="diff-add-stat">+{file.added}</span>{' '}
                <span className="diff-del-stat">−{file.deleted}</span>
              </span>
            </summary>
            <pre className="diff-patch">
              {file.patch.split('\n').map((line, index) => (
                <div key={index} className={lineClass(line)}>
                  {line}
                </div>
              ))}
            </pre>
          </details>
        ))}
      </div>
    </details>
  )
}
