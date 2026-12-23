import { useState } from 'react'
import type { AgentId } from '../../shared/agent'
import { INSTALL_COMMANDS, SIGN_IN_COMMANDS, type AgentStatus } from '../../shared/agent-setup'
import { AGENT_NAMES } from '../agents'
import { useSetup } from '../setup'

function statusLabel(status: AgentStatus | null, busy: string | null): string {
  if (busy === 'install') return 'Installing…'
  if (busy === 'connect' || busy === 'sign-in' || busy === 'switch-account') return 'Signing in…'
  if (busy === 'log-out') return 'Logging out…'
  if (!status) return 'Checking…'
  if (!status.installed) return 'Not installed'
  return status.signedIn ? 'Signed in' : 'Not signed in'
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="setup-command">
      <code>{command}</code>
      <button
        type="button"
        className="pill"
        onClick={() => {
          void navigator.clipboard.writeText(command)
          setCopied(true)
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

function BinaryField({ agent, status }: { agent: AgentId; status: AgentStatus }) {
  const setBinary = useSetup((s) => s.setBinary)
  const [editing, setEditing] = useState(false)
  const [path, setPath] = useState(status.binaryPath)
  if (!editing) {
    return (
      <div className="setup-binary">
        <span className="setup-label">Binary</span>
        <span className="setup-path" title={status.binaryPath}>
          {status.binaryPath}
        </span>
        {status.overridden && <span className="setup-tag">Override</span>}
        <button
          type="button"
          className="quiet"
          onClick={() => {
            setPath(status.binaryPath)
            setEditing(true)
          }}
        >
          Change…
        </button>
        {status.overridden && (
          <button type="button" className="quiet" onClick={() => setBinary(agent, null)}>
            Use default
          </button>
        )}
      </div>
    )
  }
  return (
    <form
      className="setup-binary"
      onSubmit={(event) => {
        event.preventDefault()
        setBinary(agent, path)
        setEditing(false)
      }}
    >
      <input aria-label={`${AGENT_NAMES[agent]} binary path`} value={path} onChange={(e) => setPath(e.target.value)} autoFocus />
      <button type="submit" className="pill primary">
        Save
      </button>
      <button type="button" className="quiet" onClick={() => setEditing(false)}>
        Cancel
      </button>
    </form>
  )
}

/**
 * One Agent's card: installed or not, signed in or not, account and plan, with install (after a confirm) and
 * sign-in. The first-run screen adds Skip; Settings → Agents adds the binary, Reconnect, Switch account and Log out.
 */
export function AgentCard({ agent, variant, onSkip }: { agent: AgentId; variant: 'first-run' | 'settings'; onSkip?: () => void }) {
  const card = useSetup((s) => s.agents[agent])
  const run = useSetup((s) => s.run)
  const [confirmingInstall, setConfirmingInstall] = useState(false)
  const { status, busy, output, failed } = card
  const name = AGENT_NAMES[agent]
  const idle = busy === null || busy === 'status'

  return (
    <section className="agent-card" aria-label={`${name} setup`} data-busy={busy ?? undefined}>
      <header className="agent-card-header">
        <span className={`agent-dot ${agent}`} />
        <h3>{name}</h3>
        <span className="agent-card-status" role="status">
          {statusLabel(status, busy)}
        </span>
      </header>

      {status?.installed && (
        <dl className="agent-card-facts">
          {status.signedIn && status.account && (
            <>
              <dt>Account</dt>
              <dd>{status.account}</dd>
            </>
          )}
          {status.signedIn && status.plan && (
            <>
              <dt>Plan</dt>
              <dd>{status.plan}</dd>
            </>
          )}
          {status.version && (
            <>
              <dt>Version</dt>
              <dd>{status.version}</dd>
            </>
          )}
        </dl>
      )}
      {status?.error && <p className="setup-error">{status.error}</p>}
      {variant === 'settings' && status && <BinaryField key={status.binaryPath} agent={agent} status={status} />}

      {confirmingInstall && idle && (
        <div className="setup-confirm" role="group" aria-label={`Install ${name}`}>
          <p>Harness will run the official installer in PowerShell:</p>
          <code>{INSTALL_COMMANDS[agent]}</code>
          {agent === 'claude' && <p className="setup-note">It also adds Claude Code’s folder to your PATH.</p>}
          <div className="setup-actions">
            <button
              type="button"
              className="pill primary"
              onClick={() => {
                setConfirmingInstall(false)
                run(agent, 'install')
              }}
            >
              Run installer
            </button>
            <button type="button" className="quiet" onClick={() => setConfirmingInstall(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {output && (
        <pre className="setup-output" aria-label={`${name} output`}>
          {output}
        </pre>
      )}

      {failed?.action === 'install' && (
        <div className="setup-failure" role="alert">
          <p>The install didn’t finish: {failed.error}</p>
          <p>Run this yourself in PowerShell, then check again:</p>
          <CopyCommand command={INSTALL_COMMANDS[agent]} />
        </div>
      )}
      {(failed?.action === 'connect' || failed?.action === 'sign-in' || failed?.action === 'switch-account') && (
        <div className="setup-failure" role="alert">
          <p>Still not signed in. Run this yourself in a terminal, then check again:</p>
          <CopyCommand command={SIGN_IN_COMMANDS[agent]} />
        </div>
      )}
      {failed?.action === 'log-out' && (
        <p className="setup-error" role="alert">
          {failed.error}
        </p>
      )}

      {!confirmingInstall && status && (
        <div className="setup-actions">
          {!status.installed && (
            <button type="button" className="pill primary" disabled={!idle} onClick={() => setConfirmingInstall(true)}>
              Install…
            </button>
          )}
          {status.installed && !status.signedIn && (
            <button type="button" className="pill primary" disabled={!idle} onClick={() => run(agent, 'sign-in')}>
              Sign in
            </button>
          )}
          {variant === 'settings' && status.installed && status.signedIn && (
            <>
              <button type="button" className="pill" disabled={!idle} onClick={() => run(agent, 'connect')}>
                Reconnect
              </button>
              <button type="button" className="pill" disabled={!idle} onClick={() => run(agent, 'switch-account')}>
                Switch account
              </button>
              <button type="button" className="pill" disabled={!idle} onClick={() => run(agent, 'log-out')}>
                Log out
              </button>
            </>
          )}
          {failed && (
            <button type="button" className="quiet" disabled={!idle} onClick={() => run(agent, 'status')}>
              Check again
            </button>
          )}
          {variant === 'first-run' && onSkip && (
            <button type="button" className="quiet" onClick={onSkip}>
              Skip
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** A failed turn's Reconnect: checks status, signs in if needed, then says to send the prompt again. */
export function Reconnect({ agent }: { agent: AgentId }) {
  const card = useSetup((s) => s.agents[agent])
  const run = useSetup((s) => s.run)
  const [started, setStarted] = useState(false)
  const { status, busy, failed } = card
  if (!started || busy === null) {
    if (started && status?.signedIn && !failed) {
      return (
        <p className="reconnect-result" role="status">
          Signed in{status.account ? ` as ${status.account}` : ''}. Send your prompt again.
        </p>
      )
    }
    return (
      <div className="reconnect">
        <button
          type="button"
          className="pill primary"
          onClick={() => {
            setStarted(true)
            run(agent, 'connect')
          }}
        >
          Reconnect
        </button>
        {started && failed && (
          <div className="setup-failure">
            <p>Still not signed in. Run this yourself in a terminal, then reconnect:</p>
            <CopyCommand command={SIGN_IN_COMMANDS[agent]} />
          </div>
        )}
      </div>
    )
  }
  return (
    <p className="reconnect-result" role="status">
      Signing in…
    </p>
  )
}
