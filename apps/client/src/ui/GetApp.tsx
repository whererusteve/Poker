import { DOWNLOAD_FILE, install, isApplePhoneOrTablet, useInstall } from '../install';
import { Screen } from './Screens';

/** Ways to keep the game: install it with its own icon, or download it as one file. */
export function GetAppScreen({ onBack }: { onBack: () => void }) {
  const { canInstall, installed } = useInstall();
  return (
    <Screen>
      <div className="setup panel prose">
        <h2 className="neon-c">Get the app</h2>

        <section className="get-app">
          <h3>Install it</h3>
          {installed ? (
            <p className="note" role="status">Installed. Look for the Hold&apos;em icon with your other apps.</p>
          ) : canInstall ? (
            <>
              <p className="note">Its own icon and its own window. The bot games work offline.</p>
              <button type="button" className="btn sun" onClick={() => void install()}>
                Install
              </button>
            </>
          ) : isApplePhoneOrTablet() ? (
            <p className="note">
              In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
              {!window.isSecureContext && ' From this address it needs a connection to the game server each time you open it.'}
            </p>
          ) : window.isSecureContext ? (
            <p className="note">
              Open your browser&apos;s menu and choose <strong>Install</strong> or <strong>Add to Home screen</strong>. If neither is
              there, this browser can&apos;t install web games: try Chrome or Edge.
            </p>
          ) : (
            <p className="note">Browsers only install games from a secure (https) address, and this one isn&apos;t.</p>
          )}
        </section>

        <section className="get-app">
          <h3>Download it</h3>
          <p className="note">
            The whole game in one file, for a computer. Double-click it to play the bots, with no internet needed. Playing with
            friends still needs their invite link.
          </p>
          <a className="btn" href={DOWNLOAD_FILE} download="holdem.html">
            Download
          </a>
        </section>

        <div className="row">
          <button type="button" className="btn ghost" onClick={onBack}>
            Back
          </button>
        </div>
      </div>
    </Screen>
  );
}

/** "Play with Friends" in the one-file download, which has no server to connect to. */
export function OnlineNeedsServer({ onBack }: { onBack: () => void }) {
  return (
    <Screen>
      <div className="setup panel">
        <h2 className="neon-m">Play with friends</h2>
        <p className="note">
          This is the download version, so it isn&apos;t connected to a game server. To join a friend&apos;s table, open the invite
          link they send you in your browser.
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={onBack} autoFocus>
            Back
          </button>
        </div>
      </div>
    </Screen>
  );
}
