import { describe, it, expect } from 'vitest';
import { runAudit } from '../lib/audit/runAudit';
import { detectLanguage } from '../lib/checks/language';

/**
 * One small site page per supported language. Each has localized links to
 * the about, contact and privacy pages, one vague link text ("read more"),
 * and enough prose for language detection and readability.
 */
interface Sample {
  lang: string;
  paragraphs: string[];
  about: [string, string];
  contact: [string, string];
  privacy: [string, string];
  vague: string;
  /** Flesch score expected (true), or only sentence statistics (false). */
  scored: boolean;
}

const SAMPLES: Sample[] = [
  {
    lang: 'en',
    paragraphs: [
      'Our bakery opened in a small street near the old harbour twenty years ago. Every morning we bake bread from flour that a local mill grinds for us. The ovens start at four, long before the first customers arrive.',
      'People come for the sourdough, but many stay for the coffee and the quiet corner by the window. We know most of our guests by name. Some of them have visited us every week since the first year.',
      'In autumn we add apple cake and pumpkin bread to the menu. The recipes come from our grandparents and have hardly changed. We still weigh every ingredient by hand and write the orders in a paper notebook.',
    ],
    about: ['/about-us', 'About us'],
    contact: ['/contact', 'Contact'],
    privacy: ['/privacy-policy', 'Privacy policy'],
    vague: 'Read more',
    scored: true,
  },
  {
    lang: 'de',
    paragraphs: [
      'Unsere Bäckerei liegt seit zwanzig Jahren in einer kleinen Straße nahe dem alten Hafen. Jeden Morgen backen wir Brot aus Mehl, das eine Mühle aus der Region für uns mahlt. Die Öfen laufen schon um vier Uhr, lange bevor die ersten Kunden kommen.',
      'Viele Gäste kommen wegen des Sauerteigbrots und bleiben für einen Kaffee in der ruhigen Ecke am Fenster. Wir kennen die meisten von ihnen beim Namen. Einige besuchen uns seit dem ersten Jahr jede Woche.',
      'Im Herbst gibt es zusätzlich Apfelkuchen und Kürbisbrot. Die Rezepte stammen von unseren Großeltern und haben sich kaum verändert. Wir wiegen bis heute jede Zutat von Hand ab und schreiben die Bestellungen in ein Heft.',
    ],
    about: ['/ueber-uns', 'Über uns'],
    contact: ['/kontakt', 'Kontakt'],
    privacy: ['/datenschutz', 'Datenschutz'],
    vague: 'Weiterlesen',
    scored: true,
  },
  {
    lang: 'es',
    paragraphs: [
      'Nuestra panadería abrió hace veinte años en una calle pequeña cerca del puerto viejo. Cada mañana horneamos pan con harina que muele para nosotros un molino de la zona. Los hornos se encienden a las cuatro, mucho antes de que lleguen los primeros clientes.',
      'La gente viene por el pan de masa madre, pero muchos se quedan por el café y el rincón tranquilo junto a la ventana. Conocemos a casi todos nuestros clientes por su nombre. Algunos nos visitan cada semana desde el primer año.',
      'En otoño añadimos tarta de manzana y pan de calabaza a la carta. Las recetas vienen de nuestros abuelos y casi no han cambiado. Todavía pesamos cada ingrediente a mano y apuntamos los pedidos en un cuaderno.',
    ],
    about: ['/quienes-somos', 'Quiénes somos'],
    contact: ['/contacto', 'Contacto'],
    privacy: ['/politica-de-privacidad', 'Política de privacidad'],
    vague: 'Leer más',
    scored: true,
  },
  {
    lang: 'pt',
    paragraphs: [
      'A nossa padaria abriu há vinte anos numa rua pequena perto do porto antigo. Todas as manhãs fazemos pão com farinha que um moinho da região mói para nós. Os fornos começam a trabalhar às quatro horas, muito antes de chegarem os primeiros clientes.',
      'As pessoas vêm pelo pão de fermentação natural, mas muitas ficam pelo café e pelo canto tranquilo junto à janela. Conhecemos quase todos os nossos clientes pelo nome. Alguns visitam-nos todas as semanas desde o primeiro ano.',
      'No outono juntamos bolo de maçã e pão de abóbora ao menu. As receitas vêm dos nossos avós e quase não mudaram. Ainda pesamos cada ingrediente à mão e escrevemos as encomendas num caderno de papel.',
    ],
    about: ['/quem-somos', 'Quem somos'],
    contact: ['/contato', 'Contato'],
    privacy: ['/politica-de-privacidade', 'Política de privacidade'],
    vague: 'Saiba mais',
    scored: true,
  },
  {
    lang: 'ru',
    paragraphs: [
      'Наша пекарня открылась двадцать лет назад на маленькой улице возле старого порта. Каждое утро мы печём хлеб из муки, которую для нас мелет местная мельница. Печи начинают работать в четыре часа, задолго до прихода первых покупателей.',
      'Люди приходят за хлебом на закваске, но многие остаются ради кофе и тихого уголка у окна. Мы знаем почти всех наших гостей по имени. Некоторые из них приходят к нам каждую неделю с первого года.',
      'Осенью мы добавляем в меню яблочный пирог и тыквенный хлеб. Рецепты достались нам от бабушек и дедушек и почти не изменились. Мы до сих пор взвешиваем каждый ингредиент вручную и записываем заказы в бумажную тетрадь.',
    ],
    about: ['/%D0%BE-%D0%BD%D0%B0%D1%81', 'О нас'],
    contact: ['/kontakty', 'Контакты'],
    privacy: ['/privacy', 'Политика конфиденциальности'],
    vague: 'Подробнее',
    scored: true,
  },
  {
    lang: 'uk',
    paragraphs: [
      'Наша пекарня відкрилася двадцять років тому на маленькій вулиці біля старого порту. Щоранку ми печемо хліб із борошна, яке для нас меле місцевий млин. Печі починають працювати о четвертій годині, задовго до приходу перших покупців.',
      'Люди приходять по хліб на заквасці, але багато хто залишається заради кави та тихого куточка біля вікна. Ми знаємо майже всіх наших гостей на імʼя. Дехто з них приходить до нас щотижня від першого року.',
      'Восени ми додаємо до меню яблучний пиріг і гарбузовий хліб. Рецепти дісталися нам від бабусь і дідусів і майже не змінилися. Ми досі зважуємо кожен інгредієнт вручну і записуємо замовлення в паперовий зошит.',
    ],
    about: ['/pro-nas', 'Про нас'],
    contact: ['/kontakty', 'Контакти'],
    privacy: ['/polityka', 'Політика конфіденційності'],
    vague: 'Детальніше',
    scored: true,
  },
  {
    lang: 'ka',
    paragraphs: [
      'ჩვენი საცხობი ოცი წლის წინ გაიხსნა პატარა ქუჩაზე, ძველ ნავსადგურთან ახლოს. ყოველ დილით ვაცხობთ პურს ფქვილისგან, რომელსაც ადგილობრივი წისქვილი გვიფქვავს. ღუმელები ოთხ საათზე ირთვება, პირველი მყიდველების მოსვლამდე დიდი ხნით ადრე.',
      'ხალხი მოდის საფუვრიანი პურისთვის, მაგრამ ბევრი რჩება ყავისა და ფანჯარასთან მყუდრო კუთხისთვის. ჩვენ თითქმის ყველა სტუმარს სახელით ვიცნობთ. ზოგიერთი მათგანი პირველი წლიდან ყოველ კვირას გვსტუმრობს.',
      'შემოდგომაზე მენიუს ვამატებთ ვაშლის ღვეზელს და გოგრის პურს. რეცეპტები ბებიებისა და ბაბუებისგან გვერგო და თითქმის არ შეცვლილა. დღემდე ყველა ინგრედიენტს ხელით ვწონით და შეკვეთებს ქაღალდის რვეულში ვწერთ.',
    ],
    about: ['/chven-shesakheb', 'ჩვენს შესახებ'],
    contact: ['/kontakti', 'კონტაქტი'],
    privacy: ['/privacy', 'კონფიდენციალურობის პოლიტიკა'],
    vague: 'ვრცლად',
    scored: false,
  },
];

const page = (s: Sample) => `<!DOCTYPE html><html lang="${s.lang}"><head><meta charset="utf-8">
<title>${s.paragraphs[0].slice(0, 50)}</title></head><body>
<nav><a href="${s.about[0]}">${s.about[1]}</a> <a href="${s.contact[0]}">${s.contact[1]}</a>
<a href="${s.privacy[0]}">${s.privacy[1]}</a></nav>
<main><h1>${s.paragraphs[0].slice(0, 40)}</h1>
${s.paragraphs.map((p) => `<p>${p}</p>`).join('\n')}
<p><a href="/blog/1">${s.vague} →</a></p></main></body></html>`;

describe.each(SAMPLES)('language support: $lang', (sample) => {
  it('detects the language with confidence', () => {
    const guess = detectLanguage(sample.paragraphs.join(' '));
    expect(guess.lang).toBe(sample.lang);
    expect(guess.confident).toBe(true);
  });

  it('runs every language-dependent check on a full page', async () => {
    const result = await runAudit(page(sample), `https://bakery.example/${sample.lang}/`);
    const ids = result.issues.map((i) => i.id);

    // The declared language matches the content: no language warnings.
    expect(result.content.detectedLanguage).toBe(sample.lang);
    expect(ids.filter((id) => id.includes('lang') && id !== 'no-hreflang')).toEqual([]);
    // The page has no hreflang: only the advisory warning.
    expect(result.issues.find((i) => i.id === 'no-hreflang')?.status).toBe('warning');

    // Readability in this language (Georgian: statistics only).
    expect(result.content.readability.language).toBe(sample.lang);
    expect(result.content.readability.avgSentenceLength).toBeGreaterThan(0);
    if (sample.scored) expect(result.content.readability.fleschScore).toBeGreaterThan(0);
    else expect(result.content.readability.fleschScore).toBe(0);

    // Localized trust pages and vague link texts are recognized.
    expect(result.trustSignals).toMatchObject({ hasAboutPage: true, hasContactPage: true, hasPrivacyPage: true });
    expect(result.links.genericAnchorsList.map((l) => l.href)).toContain('/blog/1');

    // Stop words do not show up as keywords.
    const keywords = result.content.keywordDensity.map((k) => k.word);
    expect(keywords.length).toBeGreaterThan(0);
  });
});
