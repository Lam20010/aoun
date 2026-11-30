// This part of the call can listen and offer help. Only the scheduling phase can query or book a slot.
type Translate = (ar: string, en: string) => string;
type Concern = 'transport' | 'fear' | 'work' | 'distance' | 'cost' | 'awareness' | 'other';

export function screeningAnswer(words: string) {
  const yes = /^(?:(?:وعليكم السلام|ايه|اي|نعم) )*(?:نعم|اي|ايه|ايوه|اكيد|عادي|ابشري|ايوا|اوكي|طيب|تمام|يناسبني|مناسب|تفضلي|تفضل|اكدي|اكد|اكدي الموعد|اكد الموعد|موافقه?|ايه دوري|ايه شوفي|احجزيه|yes|yes please|sure|confirm|book it)(?: (?:لو سمحتي|الله يعافيك|يناسبني|مناسب|عادي|الحين))?$/.test(words);
  const no = /^(?:(?:لا|لا لا|no)(?: شكرا| والله| ما يناسبني)?|مو هذا|غيره|no thanks)$/.test(words);
  const stop = /(?:ما ?(?:ابي|ابغي|ابغا|ودي) (?:احجز|موعد|اكمل|اتكلم)|(?:^| )(?:مابي|ما ابي|ما ابغي|ما ابغا)(?:$| ما اقدر)|خلاص شكرا|خلاص وقفي|(?:^|الحين )مشغوله?$|مو وقته|وقت ثاني نتكلم|later please|not now|don t want to book|not interested|^stop$|^انهاء$)/.test(words);
  return { yes, no, stop };
}

export function screeningGreeting(t: Translate, male: boolean) {
  const name = male ? 'رفيد' : 'رفيدة';
  return t('السلام عليكم، معك ' + name + ' من عون. أدقّ عليك بخصوص الفحص المبكر. يناسبك نتكلّم الحين؟',
    'Hello, this is ' + (male ? 'Rafeed' : 'Rufaydah') + ' from Aoun, calling about screening. Is now a good time to talk?');
}

export function screeningConcern(words: string): Concern | undefined {
  if (/ما (?:احتاج|ابي|ابغي|ابغا) (?:توصيل|مواصلات)|بدون توصيل|don t need a ride/.test(words)) return;
  if (/مواصلات|توصيل|(?:ما عندي|بدون) (?:مشوار|سياره|احد (?:يوديني|يوصلني))|ما (?:اقدر|اقدر اني) اوصل|no (?:ride|transport|car)|need a ride/.test(words)) return 'transport';
  if (/خايف|خوف|اخاف|خفت|توتر|قلق|متخوف|محرج|مستحي|worri|afraid|scared|anxious|nervous/.test(words)) return 'fear';
  if (/دوام|شغل|مشاغل|(?:ما عندي|ما لقيت|ما كان عندي|ضيق) وقت|انشغل|مشغول|after work|work hours|too busy|no time/.test(words)) return 'work';
  if (/بعيد|مسافه|(?:ما فيه|مافي|ما عندي) (?:مركز|مستشفي|مكان) قريب|far away|too far|distance/.test(words)) return 'distance';
  if (/غالي|تكلف|فلوس|السعر|cost|expensive/.test(words)) return 'cost';
  if (/ما (?:كنت )?(?:ادري|اعرف)|ما حسيت|ما فيني شي|ما احتاجه|ليه افحص|وش فايد|didn t know|feel fine|why screen/.test(words)) return 'awareness';
}

const longAgo = /من زمان|لي (?:فتره|سنين)|من فتره طويله|من (?:[٠-٩0-9]+|ثلاث|اربع|خمس) (?:سنين|سنوات)|قبل (?:سنتين|سنوات|سنين|كم سنه|(?:[٠-٩0-9]+|ثلاث|اربع|خمس) (?:سنين|سنوات))|long (?:time )?ago|years ago/;
const never = /(?:ما|مب|مو) (?:قد |سبق |عمري )?(?:سويت|فحصت|عملت)|ولا مره|اول مره|ما سبق|ما عمري|haven t|have not|never|not yet/;
export function recentlyScreened(words: string) {
  if (never.test(words) || longAgo.test(words) || /ما (?:سويته|فحصت) (?:قريب|مؤخر)/.test(words)) return false;
  return /(?:توي|توني|توها|قبل اسبوع|الشهر (?:اللي فات|الماضي)|هالاسبوع|الاسبوع (?:اللي فات|الماضي)|امس|هالشهر|قبل شهر|قبل يومين|(?:^| )قريب(?:ا|ه)?(?: |$)|مؤخرا|recently|last (?:week|month)|yesterday|just had|already (?:did|had|completed)|سويته (?:في|عند|بمركز|بمستشفي)|فحصت (?:في|عند|بمركز|بمستشفي))/.test(words);
}
export class ScreeningConversation {
  phase: 'permission' | 'history' | 'when' | 'reason' | 'offer' | 'scheduling' | 'closed' = 'permission';
  ride = false;
  time: 'evening' | 'morning' | undefined;
  constructor(private t: Translate, private male: boolean) {}

  private offer(concern: Concern) {
    this.phase = 'offer';
    this.ride = concern === 'transport';
    const t = this.t;
    switch (concern) {
      case 'transport':
        if (this.time === 'evening') return t(this.male ? 'أفهم عليك. صعب ترتّب المشوار بعد الدوام. ودّك أشوف لك موعد بالمساء، ومعه توصيل؟' : 'أفهم عليك. صعب ترتّبين المشوار بعد الدوام. ودّك أشوف لك موعد بالمساء، ومعه توصيل؟', 'It’s hard to arrange a ride after work. Would you like me to look for an evening visit with a ride?');
        return t('أفهم عليك، المشوار هو اللي صعّبها. ودّك أشوف لك موعد معه توصيل؟', 'Getting there has been difficult. Would you like me to look for a visit with a ride?');
      case 'fear': return t(this.male ? 'أفهم قلقك. تقدر تسأل عن كل خطوة قبل الفحص. ودّك أشوف لك موعد؟' : 'أفهم قلقك. تقدرين تسألين عن كل خطوة قبل الفحص. ودّك أشوف لك موعد؟', 'That sounds worrying. You can ask the team to explain each step before you decide. Would you like me to look for a visit?');
      case 'work': return t('واضح إن الوقت مع الدوام صعب. ودّك أشوف لك موعد يناسب جدولك؟', 'It sounds hard to fit a visit around work. Would you like me to look for a time that fits your schedule?');
      case 'distance': return t('أفهم عليك، بُعد المركز يصعّب المشوار. ودّك أشوف لك المراكز المتاحة في منطقتك؟', 'A long trip can make it hard to attend. Would you like me to check the available centers in your area?');
      case 'cost': return t('أفهم إن التكلفة تفرق معك. ودّك أبحث لك عن موعد مجاني؟', 'I hear that cost matters. Would you like me to look for a free visit?');
      case 'awareness': return t('الفحص المبكر ممكن يفيد حتى لو ما فيه أعراض. ودّك أشوف لك موعد؟', 'Screening can be useful even when you feel well. Would you like me to look for a visit?');
      default: return t('شكرًا إنك شاركتني. القرار لك، ونقدر نمشي على راحتك. ودّك أشوف لك موعد؟', 'Thank you for telling me. You can take this at your pace. Would you like me to look for a visit?');
    }
  }

  reply(words: string, yes: boolean, no: boolean, stop: boolean): string | undefined {
    const t = this.t;
    if (this.phase === 'closed') return t('على راحتك، يعطيك العافية.', 'Of course. Take care.');
    if (/مساء|المسا|بعد الدوام|المغرب|الليل|evening|after work/.test(words)) this.time = 'evening';
    else if (/صباح|الصبح|morning/.test(words)) this.time = 'morning';
    const exploring = this.phase !== 'scheduling';
    const concern = screeningConcern(words);
    const privateReason = /ما (?:ودي|ابي|ابغي) (?:اقول|اجاوب|اتكلم عن السبب)|افضل ما اقول|prefer not to say/.test(words);
    if (privateReason && ['history', 'when', 'reason'].includes(this.phase)) return this.offer('other');
    if (stop || /(?:ما (?:ودي|ابي|ابغي|ابغا) (?:موعد|احجز|اكمل)|ما يناسبني الحين|خلينا وقت ثاني|مو الحين|مشغول[ه]? الحين|مانيب فاضي|لا تحجز|لا شكرا|not a good time)/.test(words) || (no && ['permission', 'offer'].includes(this.phase))) {
      this.phase = 'closed';
      return t('على راحتك، يعطيك العافية.', 'Of course. Take care.');
    }
    // A bare date only answers the history question. A later mention must identify the screening.
    const completed = /سويت|مسوي|فحصت|عملت الفحص|screened|had (?:it|the test)|already did/.test(words);
    if ((completed || (!concern && ['history', 'when'].includes(this.phase) && !/مركز|مكان|مستشفي/.test(words))) && recentlyScreened(words)) {
      this.phase = 'closed';
      return t('يعطيك العافية. دامك سويت الفحص، ما راح أحجز لك موعد ثاني في هالمكالمة.', 'Thanks for letting me know. Since you’ve had the screening, I’ll leave a new visit off this call.');
    }
    if (!exploring) return;
    if (this.phase === 'offer' && (yes || /^(?:ايه? |نعم )?(?:ابحثي|دوري|شوفي|احجزي|رتبي|ابحث|دور|شوف)(?: |$)|yes please|please (?:look|book)/.test(words))) {
      this.phase = 'scheduling'; return;
    }
    if (concern) return this.offer(concern);
    if (this.phase === 'offer') return t('آخذ موافقتك أول. ودّك أبحث عن موعد؟', 'It’s your choice. Would you like me to check available visits?');
    if ((this.phase === 'history' || this.phase === 'when' || this.phase === 'permission') && (never.test(words) || longAgo.test(words) || (no && this.phase !== 'permission'))) {
      this.phase = 'reason';
      return t(this.male ? 'إذا ودّك تقول لي، وش اللي خلّى الفحص يتأجّل؟' : 'على راحتك. إذا ودّك تقولين لي، وش اللي صعّب عليك تروحين للفحص؟', 'If you’re comfortable sharing, what has made screening difficult so far?');
    }
    if (this.phase === 'reason') return this.offer('other');
    if (this.phase === 'history' || this.phase === 'when') {
      if (this.phase === 'when' || /ما اذكر|ما اتذكر|مدري|ماني متاكد|not sure|don t remember/.test(words)) return this.offer('other');
      this.phase = 'when';
      return t('على وجه التقريب، كان الفحص قريب أو من زمان؟', 'Roughly, was that screening recent or a long time ago?');
    }
    if (yes || /عندي وقت|يناسبني|تفضلي|تفضل|توكلي|go ahead|good time/.test(words)) {
      this.phase = 'history';
      return t(this.male ? 'متى آخر مرة سويت هالفحص، إذا سبق وسويته؟' : 'سبق وسوّيتي هالفحص؟ وإذا إيه، تذكرين متى آخر مرّة؟', 'When did you last have this screening, if you’ve had it before?');
    }
    return t('حيّاك الله. يناسبك نتكلّم شوي عن الفحص؟', 'Hello. Is now a good time to talk about screening?');
  }
}
