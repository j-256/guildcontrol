export const GUIDE_SHELL_ARGUMENT = `const apostrophe = String.fromCharCode(39);
  const doubleQuote = String.fromCharCode(34);
  const posixApostrophe = apostrophe + doubleQuote + apostrophe + doubleQuote + apostrophe;
  const shellArgument = (value, kind) => {
    if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
    const escaped = kind === 'powershell'
      ? value.split(apostrophe).join(apostrophe + apostrophe)
      : value.split(apostrophe).join(posixApostrophe);
    return apostrophe + escaped + apostrophe;
  };`
