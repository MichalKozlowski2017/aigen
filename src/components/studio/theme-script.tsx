import { THEME_STORAGE_KEY } from "./theme";

/** Ustawia data-theme przed pierwszym rysowaniem (domyślnie jasny). */
export function ThemeScript() {
  const code = `(function(){var t="light";try{var s=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(s==="dark"||s==="light")t=s;}catch(e){}document.documentElement.setAttribute("data-theme",t);})();`;

  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
