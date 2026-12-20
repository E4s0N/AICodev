// The production icon, as GitHub shows the aicodev app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/aicodev-black-web-apple-touch-180.png";

export function AicodevAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
