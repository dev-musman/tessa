export type CharGroup = { name: string; chars: string[] };
const g = (name: string, s: string) => ({ name, chars: Array.from(s.replace(/\s+/g, "")) });
export const EMOJI: CharGroup[] = [
  g("Smileys", "😀😃😄😁😆😅😂🤣🙂😉😊😇🥰😍😘😋😜🤪🤔😐😑😶🙄😏😴😷🤒🥳😎🤓😢😭😤😡"),
  g("Gestures", "👍👎👌✌️🤞🤝👏🙌🙏💪👋✋👀🧠"),
  g("Symbols", "❤️🧡💛💚💙💜🖤💯✅❌⚠️❓❗⭐🔥✨🎉🎯💡📌📎🔒🔓⏰📅"),
  g("Objects", "💻📱📧📞📄📊📈📉📁🗂️🖊️✏️📝🔍🔔🏷️"),
];
export const SPECIAL: CharGroup[] = [
  g("Punctuation", "—–…•·‹›«»“”‘’„‚§¶†‡‰′″"),
  g("Currency", "€£¥¢₹₽₩₺₿$"),
  g("Math", "±×÷≠≈≤≥∞√∑∏∫∂∆∇∈∉∪∩⊂⊃≡∝°µπΩ"),
  g("Arrows", "←→↑↓↔↕⇐⇒⇔↩↪↶↷"),
  g("Latin", "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝßàáâãäåæçèéêëìíîïñòóôõöøùúûüýÿŒœ"),
  g("Greek", "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρστυφχψω"),
  g("Symbols", "©®™℠№℃℉♠♣♥♦☐☑☒✓✗"),
];
