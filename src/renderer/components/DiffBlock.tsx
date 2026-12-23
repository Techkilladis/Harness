import { ChevronDown, FileDiff as FileDiffIcon, Pencil } from 'lucide-react'
import type { FileDiff } from '../../shared/event-log'

function lineClass(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'diff-line add'
  if (line.startsWith('-') && !line.startsWith('---')) return 'diff-line del'
  if (line.startsWith('@@')) return 'diff-line hunk'
  return 'diff-line'
}

function Stats({ added, deleted }: { added: number; deleted: number }) {
  return (
    <span className="diff-stats">
      <span className="diff-add-stat">+{added}</span> <span className="diff-del-stat">−{deleted}</span>
    </span>
  )
}

/**
 * A turn's changes: a centred "n files changed +a −d  Review diff" pill that opens one card per file, each
 * expanding to its read-only unified diff. Opening it counts as reviewing the turn's changes (`onReview`).
 */
export function DiffBlock({ files, onReview }: { files: FileDiff[]; onReview?: () => void }) {
  const totalAdded = files.reduce((sum, file) => sum + file.added, 0)
  const totalDeleted = files.reduce((sum, file) => sum + file.deleted, 0)

  return (
    <details className="diff-block" onToggle={(event) => event.currentTarget.open && onReview?.()}>
      <summary>
        <FileDiffIcon aria-hidden="true" />
        <span>
          {files.length} {files.length === 1 ? 'file' : 'files'} changed
        </span>
        <Stats added={totalAdded} deleted={totalDeleted} />
        <span className="diff-review">Review diff</span>
      </summary>
      <div className="diff-files">
        {files.map((file) => (
          <details key={file.path} className="diff-file">
            <summary>
              <Pencil aria-hidden="true" />
              <code className="diff-path">{file.path}</code>
              <Stats added={file.added} deleted={file.deleted} />
              <ChevronDown className="disclosure" aria-hidden="true" />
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
