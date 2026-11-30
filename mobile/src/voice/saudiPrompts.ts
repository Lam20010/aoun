import { normalized } from './turns';

// Fixed Saudi Arabic recordings stay on the phone. Only an exact prompt can select a clip.
export const saudiPrompts: Record<string, number> = {
  [normalized('السلام عليكم، معك رفيدة من عون. أدقّ عليك بخصوص الفحص المبكر. يناسبك نتكلّم الحين؟')]: require('../../assets/rufaydah/greeting.mp3'),
  [normalized('سبق وسوّيتي هالفحص؟ وإذا إيه، تذكرين متى آخر مرّة؟')]: require('../../assets/rufaydah/history.mp3'),
  [normalized('على راحتك. إذا ودّك تقولين لي، وش اللي صعّب عليك تروحين للفحص؟')]: require('../../assets/rufaydah/reason.mp3'),
  [normalized('أفهم عليك. صعب ترتّبين المشوار بعد الدوام. ودّك أشوف لك موعد بالمساء، ومعه توصيل؟')]: require('../../assets/rufaydah/transport.mp3'),
  [normalized('سم، كيف أقدر أخدمك؟')]: require('../../assets/rufaydah/wake.mp3'),
  [normalized('تأكّد موعدك ورتّبنا لك التوصيل. تلقين التفاصيل في مواعيدي. يعطيك العافية.')]: require('../../assets/rufaydah/confirmed.mp3'),
};
