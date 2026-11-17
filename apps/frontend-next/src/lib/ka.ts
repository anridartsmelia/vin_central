/**
 * Georgian, keyed by the English sentence in the source.
 *
 * Written for a dealer, not a statistician — the same standard the English
 * holds itself to. Where a term is genuinely English in Georgian trade speech
 * (VIN, API, CRPS) it stays English rather than being translated into
 * something nobody says out loud.
 *
 * A missing entry falls back to the English, which is why this file can grow
 * without anything breaking. `npm run i18n:check` lists what is still missing.
 */
export const KA: Record<string, string> = {
  // ---- shell, tabs, chrome
  'One car, everything': 'ერთი მანქანა, ყველაფერი',
  'How many will sell': 'რამდენი გაიყიდება',
  'What one car is worth': 'რა ღირს ერთი მანქანა',
  'What to bid': 'რამდენი შევთავაზოთ', // [native] 8.3: no ფსონი / "დადება"
  'How it works': 'როგორ მუშაობს',

  // ---- the car form
  'The car': 'მანქანა',
  'car model': 'მოდელი',
  'model year': 'გამოშვების წელი',
  'mileage (km)': 'გარბენი (კმ)',
  'body type': 'ძარის ტიპი', // 8.3: 'ტიპი' alone retired
  'repair cost $': 'შეკეთების ღირებულება $',
  // [native] register: controls address the reader formally (თქვენ), as the new screens do
  'type to search, e.g. camry or xv50': 'აკრიფეთ საძიებლად, მაგ. camry ან xv50',
  'choose a car above': 'აირჩიეთ მანქანა ზემოთ',
  'no forecast for this car': 'ამ მანქანაზე პროგნოზი არ არის',

  // ---- the three headline cards
  'Time to sell': 'გაყიდვის ვადა',
  'half sold by then': 'ნახევარი ამ დროისთვის გაიყიდება',
  'by': 'თარიღისთვის',
  'cars like this sell for': 'ასეთი მანქანები იყიდება',
  'mileage and year': 'გარბენი და წელი',
  'depreciation': 'გაუფასურება',
  'Buying pressure': 'შესყიდვის წნეხი',
  'Market pressure': 'საბაზრო წნეხი',
  'External events': 'გარე მოვლენები',
  'Resale price': 'გადაყიდვის ფასი',
  'Resale price in six months': 'გადაყიდვის ფასი ექვს თვეში',
  'Which way sales are heading': 'საით მიდის გაყიდვები',
  'How long it takes to sell': 'რამდენი დრო სჭირდება გაყიდვას',
  'How long the money is tied up': 'რამდენ ხანს არის ფული გაყინული',
  'What happens to a car listed today': 'რა ემართება დღეს გამოტანილ მანქანას',
  'How the number is built': 'როგორ შედგა ეს ციფრი',
  'Maximum bid': 'მაქსიმალური ფასი აუქციონზე',
  'bid no more than this': 'ამაზე მეტს ნუ შესთავაზებთ', // [native] 8.3: no ფსონი / "დადება"
  'this model': 'ეს მოდელი',
  'every car on the market': 'ყველა მანქანა ბაზარზე',
  'taken down without selling': 'მოიხსნა გაუყიდავად',
  'never finds a buyer': 'ვერასდროს პოულობს მყიდველს',
  'sells within 3 months': 'იყიდება 3 თვეში',
  'change': 'ცვლილება',

  // ---- sections
  'The forecast': 'პროგნოზი',
  'What the forecast would have said, and what happened':
    'რას იტყოდა პროგნოზი და რა მოხდა სინამდვილეში',
  'Every way the next four months could go':
    'ყველა გზა, რომლითაც შეიძლება წავიდეს მომდევნო ოთხი თვე',
  'Does the forecast get worse further out?':
    'უარესდება თუ არა პროგნოზი შორ ვადაზე?',

  // ---- chart legends and axes
  'Sales so far': 'გაყიდვები აქამდე',
  'Forecast': 'პროგნოზი',
  'What really happened': 'რა მოხდა სინამდვილეში',
  'Likely range': 'სავარაუდო დიაპაზონი',
  'Wider range': 'უფრო ფართო დიაპაზონი',
  'Forecast made here': 'აქ გაკეთდა პროგნოზი',
  'cars sold per month': 'გაყიდული მანქანა თვეში',
  'months ahead': 'თვე წინ',
  'months on the lot': 'თვე მოედანზე',
  'Lower is better': 'ნაკლები სჯობს',
  'One possible future': 'ერთი შესაძლო მომავალი',
  'Middle of them all': 'ყველას შუა',
  'Sold': 'გაიყიდა',
  'Taken down': 'მოიხსნა',
  'pulled from sale without selling': 'მოიხსნა გაყიდვიდან გაუყიდავად',
  'left over': 'დარჩენილი',
  'newly listed': 'ახლად გამოტანილი',
  'we expect to sell': 'ველოდებით გაყიდვას',
  'Case for a rise': 'ზრდის მტკიცებულება',
  'Case for a fall': 'კლების მტკიცებულება',
  'Confirmed': 'დადასტურებული',
  'Alert': 'სიგნალი',
  'today': 'დღეს',
  '1 month in 2 lands inside this': '2 თვიდან 1 ამ დიაპაზონში ხვდება',
  'Share of cars bought at auction that ever reach the market':
    'აუქციონზე ნაყიდი მანქანების წილი, რომელიც ბაზრამდე აღწევს',
  'Share of cars on the lot that sell each month':
    'მოედანზე მდგარი მანქანების წილი, რომელიც თვეში იყიდება',

  // ---- leaderboard columns
  'method': 'მეთოდი',
  'Overall error': 'საერთო ცდომილება',
  'Up-or-down call': 'ზრდა თუ კლება',
  'Direction right': 'მიმართულება სწორი',

  // ---- method names
  'Blend, equal parts': 'ნაზავი, თანაბრად',
  'Blend, weighted': 'ნაზავი, აწონილი',
  'Trend + season': 'ტრენდი + სეზონი',
  'Same month last year': 'იგივე თვე შარშან',
  'Repeat last month': 'გავიმეოროთ წინა თვე',
  'Average of last 3 months': 'ბოლო 3 თვის საშუალო',
  'Average of last 6 months': 'ბოლო 6 თვის საშუალო',
  'By time on the lot': 'მოედანზე გატარებული დროით',
  'Machine learning (trees)': 'მანქანური სწავლება (ხეები)',
  'Whole market': 'მთელი ბაზარი',
  'By body type': 'ძარის ტიპის მიხედვით',
  'By model': 'მოდელის მიხედვით',

  // ---- volume tab controls
  'we already know': 'უკვე ვიცით',
  'we predict it too': 'ამასაც ვაპროგნოზებთ', // 8.3 verb form (მათაც ვაპროგნოზებთ)

  // ---- model guide families
  'Simple rules': 'მარტივი წესები',
  'Statistics': 'სტატისტიკა',
  'Machine learning': 'მანქანური სწავლება',
  'Neural networks': 'ნეირონული ქსელები',
  'Pretrained AI': 'წინასწარ გაწვრთნილი AI',
  // 'ენობრივი მოდელი' is the established Georgian name of the technology (LLM), so it keeps
  // მოდელი; every other forecaster is a მეთოდი (8.3). Listed in docs/ka-terms-review.md.
  'Language models': 'ენობრივი მოდელები', // [native]
  'What it learns from': 'რისგან სწავლობს',
  'Where it is strong': 'რაში არის ძლიერი',
  'Where it is weak': 'რაში არის სუსტი',
  'What it costs to run': 'რა უჯდება გაშვება',
  'has results': 'აქვს შედეგები',
  'not installed': 'არ არის დაყენებული',
  'not switched on': 'ჩართული არ არის',
  'no results yet': 'შედეგები ჯერ არ არის',
  'fell back — not itself': 'დაბრუნდა სარეზერვოზე — არა თავად',
  'More complicated is not better': 'უფრო რთული არ ნიშნავს უკეთესს',

  // ---- filled after wiring t() through the components and seeing the gaps
  'every forecast here is tested against months that have already happened, so you can see how well it did':
    'აქ ყველა პროგნოზი შემოწმებულია უკვე გასულ თვეებზე, ასე რომ ხედავთ რამდენად კარგად იმუშავა',
  'The three forecasts a buying decision rests on, for one car: what it will be worth, how long your money is tied up, and which way its part of the market is moving. Each is the same model the other tabs show, gathered here rather than recomputed.':
    'სამი პროგნოზი, რომელზეც ყიდვის გადაწყვეტილება დგას, ერთი მანქანისთვის: რა ეღირება, რამდენ ხანს იქნება ფული გაყინული და საით მიდის ბაზრის ეს ნაწილი. თითოეული იგივე მეთოდია, რასაც სხვა ჩანართები აჩვენებს — უბრალოდ აქ ერთადაა თავმოყრილი.',
  'Worth in {n} months': 'ეღირება {n} თვეში',
  'this car, {n} months out': 'ეს მანქანა, {n} თვის შემდეგ',
  '{n} sales': '{n} გაყიდვა',
  'never sell': 'ვერასდროს გაიყიდება',
  'Every forecast on this site comes from one of the methods below. They are listed in order of how much they assume: the first assumes almost nothing, the last assumes a great deal.':
    'ამ საიტზე ყველა პროგნოზი ქვემოთ ჩამოთვლილი მეთოდებიდან მოდის. დალაგებულია იმის მიხედვით, რამდენს უშვებენ: პირველი თითქმის არაფერს, ბოლო — ძალიან ბევრს.',
  'No car matches': 'მანქანა ვერ მოიძებნა',
  'Try just the model, like': 'სცადეთ მხოლოდ მოდელი, მაგალითად',

  'Prices for this model move {rate}% a year, so waiting costs about ${cost} a month. Fitted on {n} past sales.':
    'ამ მოდელის ფასები წელიწადში {rate}%-ით იცვლება, ანუ ლოდინი თვეში დაახლოებით ${cost} გიჯდება. აგებულია {n} წარსულ გაყიდვაზე.',

  // ---- flags
  'A rule change is in force': 'ძალაშია წესის ცვლილება',
  'A rule change has been announced': 'გამოცხადებულია წესის ცვლილება',
  'This model is not in our list yet': 'ეს მოდელი ჯერ არ არის ჩვენს სიაში',
  'Not enough sales of this car': 'ამ მანქანის გაყიდვები არასაკმარისია',
  'New generation — short history': 'ახალი თაობა — მოკლე ისტორია',
  'This car is unusual for its model': 'ეს მანქანა უჩვეულოა თავისი მოდელისთვის',
  'Heavy buying of this model lately': 'ბოლო დროს ამ მოდელს აქტიურად ყიდულობენ',
  'Too few past purchases to compare against': 'შესადარებლად წარსული შესყიდვები ცოტაა',
  'The market shifted recently': 'ბაზარი ბოლო დროს შეიცვალა',
  'Check the details you entered': 'შეამოწმე შეყვანილი მონაცემები',
  'we will not give a number for this one.': 'ამაზე ციფრს არ დავასახელებთ.',

  // ---- dynamic sentences (placeholder keys)
  '{n} chances in 100 that sales rise — likely':
    '100-დან {n} შანსი, რომ გაყიდვები გაიზრდება — სავარაუდოდ დიახ',
  '{n} chances in 100 that sales rise — unlikely':
    '100-დან {n} შანსი, რომ გაყიდვები გაიზრდება — ნაკლებად სავარაუდოა',
  '{n} chances in 100 that sales rise — too close to call':
    '100-დან {n} შანსი, რომ გაყიდვები გაიზრდება — ძნელი სათქმელია',
  'Based on {n} months of real listings for this car.':
    'დაფუძნებულია ამ მანქანის {n} თვის რეალურ განცხადებებზე.',
  'for {seg} as a whole, not this one model':
    'მთელი ძარის ტიპისთვის ({seg}), და არა მხოლოდ ამ ერთი მოდელისთვის', // [native] // 9.2: label construction, no glued suffix

  // ---- trend + bid cards
  'rising': 'იზრდება', 'falling': 'ეცემა', 'flat': 'უცვლელია',
  'cars we expected to sell in 4 months': 'რამდენი მანქანა ველოდებოდით რომ გაიყიდებოდა 4 თვეში',
  'cars that actually sold': 'რამდენი გაიყიდა სინამდვილეში',
  'how far off we were': 'რამდენად ავცდით',
  'maximum bid': 'მაქსიმალური ფასი აუქციონზე',
  'what it should sell for in 6 months': 'რა უნდა დაჯდეს 6 თვეში',
  'cost of getting it here': 'აქ ჩამოტანის ხარჯი',
  'repairs': 'შეკეთება',
  'the profit you want': 'სასურველი მოგება',
  'held back in case it sells low': 'უსაფრთხოების მარაგი, თუ იაფად გაიყიდა', // [native] 8.3 safety cushion
  'months you wait, for the ones that do sell': 'რამდენ თვეს ელოდები, იმათთვის ვინც იყიდება',

  // ---- chart tooltips and legend hints
  'forecast': 'პროგნოზი',
  'actually sold': 'რეალურად გაიყიდა',
  'likely range': 'სავარაუდო დიაპაზონი',
  'market minus forecast': 'ბაზარი მინუს პროგნოზი',
  'sold': 'გაიყიდა',
  'before the forecast': 'პროგნოზამდე',
  'what actually happened before the forecast was made':
    'რა მოხდა სინამდვილეში პროგნოზის გაკეთებამდე',
  'the months after the forecast, for comparison': 'პროგნოზის შემდგომი თვეები, შესადარებლად',
  'each faint line is one way the next four months could go':
    'ყოველი ღია ხაზი ერთი გზაა, როგორც შეიძლება წავიდეს მომდევნო ოთხი თვე',
  'half the futures sit above this line, half below':
    'მომავლების ნახევარი ამ ხაზს ზემოთაა, ნახევარი — ქვემოთ',
  'where 1 month in 2 lands': 'სადაც 2 თვიდან 1 ხვდება',
  'the actual months, for comparison': 'რეალური თვეები, შესადარებლად',
  'enough evidence to suspect a shift': 'საკმარისი მტკიცებულება ცვლილების საეჭვოდ',
  'enough to be confident': 'საკმარისი დარწმუნებისთვის',
  'Forecast against what actually sold': 'პროგნოზი რეალურად გაყიდულთან შედარებით',
  'Individual possible futures and the range they imply':
    'ცალკეული შესაძლო მომავლები და მათგან გამომდინარე დიაპაზონი',
  'How far off each method is, by months ahead':
    'რამდენად ცდება თითოეული მეთოდი, თვეების მიხედვით',
  'How unsold stock carries into the next month':
    'როგორ გადადის გაუყიდავი მარაგი მომდევნო თვეში',
  'Language / ენა': 'ენა',

  // ---- score column tooltips
  'How often it called rising or falling correctly. Higher is better.':
    'რამდენად ხშირად გამოიცნო მიმართულება სწორად. მეტი სჯობს.',

  // ---- signal grades
  'strong signal': 'ძლიერი სიგნალი',
  'thin signal': 'სუსტი სიგნალი',
  'insufficient signal': 'არასაკმარისი სიგნალი',
  'enough sales here to forecast monthly': 'აქ საკმარისი გაყიდვაა თვიური პროგნოზისთვის',
  'few sales a month — read the range, not the middle':
    'თვეში ცოტა გაყიდვაა — უყურეთ დიაპაზონს და არა შუა მნიშვნელობას',

  // ---- collapsible method notes
  'Why two of the adjustments currently change nothing':
    'რატომ არ ცვლის ამჟამად ორი შესწორება არაფერს',
  'Why time-to-sell is kept apart from price':
    'რატომ არის გაყიდვის ვადა ფასისგან განცალკევებული',
  'Why this shows the whole body type, not just this model':
    'რატომ აჩვენებს მთელ ძარის ტიპს და არა მხოლოდ ამ მოდელს',
  'How we score a forecast, and why not simple accuracy':
    'როგორ ვაფასებთ პროგნოზს და რატომ არა უბრალო სიზუსტით',

  // ---- card notes
  'Sale prices are not available in this data, so no price forecast can be made.':
    'ამ მონაცემებში გაყიდვის ფასები არ არის, ამიტომ ფასის პროგნოზი ვერ კეთდება.',
  'What this car should sell for six months from now, and every step that got us there.':
    'რა უნდა დაჯდეს ეს მანქანა ექვსი თვის შემდეგ და ყოველი ნაბიჯი, რამაც აქამდე მიგვიყვანა.',

  // ---- the long explanatory prose
  'Shown next to the price, never folded into it. Asking more does not get you more — it only ties your money up for longer.':
    'ნაჩვენებია ფასის გვერდით და არასოდეს მასში ჩაკეცილი. მეტის მოთხოვნა მეტს არ მოგცემს — უბრალოდ ფულს უფრო დიდხანს გიყინავს.',
  'How many of this model the company has been buying at auction lately, against its own normal rate. Cars bought now reach the market in about five months, so this is the earliest warning of a glut that exists.':
    'რამდენ ასეთ მოდელს ყიდულობს კომპანია აუქციონზე ბოლო დროს, საკუთარ ჩვეულ ტემპთან შედარებით. დღეს ნაყიდი მანქანები ბაზარზე დაახლოებით ხუთ თვეში მოხვდება, ამიტომ ეს ყველაზე ადრეული გაფრთხილებაა მოსალოდნელი გადატვირთვის შესახებ.',
  'A real collapse happened here in late 2022. The detector caught it six months later, and cried wolf on 18% of the other months.':
    '2022 წლის ბოლოს აქ რეალური ვარდნა მოხდა. დეტექტორმა ის ექვსი თვის შემდეგ დაიჭირა და დანარჩენი თვეების 18%-ზე ცრუ განგაში ატეხა.',
  'Correctly stayed quiet through the 2022 supply collapse — that was not a demand problem — and flagged the genuine demand fall in late 2025.':
    'სწორად გაჩუმდა 2022 წლის მიწოდების ვარდნისას — ეს მოთხოვნის პრობლემა არ იყო — და მონიშნა მოთხოვნის ნამდვილი ვარდნა 2025 წლის ბოლოს.',
  'The lower track is the reason this is not just a line going down. One bad month proves nothing, so the detector adds up small deviations until they amount to a case. That is what lets it catch a slow shift no single month would flag — and also why it is late rather than instant.':
    'ქვედა ზოლი სწორედ იმიტომაა, რომ ეს არ არის უბრალოდ დაღმავალი ხაზი. ერთი ცუდი თვე არაფერს ამტკიცებს, ამიტომ დეტექტორი მცირე გადახრებს აგროვებს, სანამ ისინი მტკიცებულებად არ იქცევა. სწორედ ეს აძლევს საშუალებას დაიჭიროს ნელი ცვლილება, რომელსაც ვერცერთი ცალკეული თვე ვერ მონიშნავდა — და ამიტომვეა ის დაგვიანებული და არა მყისიერი.',
  'this key sells too rarely to support a monthly forecast. The number is shown for completeness; do not act on it.':
    'ეს პოზიცია იმდენად იშვიათად იყიდება, რომ თვიურ პროგნოზს ვერ უძლებს. ციფრი სისრულისთვისაა ნაჩვენები; მასზე დაყრდნობით ნუ იმოქმედებთ.',

  // ---- placeholder keys and section ledes
  '{seg} volume':
    '{seg} — მოცულობა',
  'How {seg} has been moving':
    'როგორ მოძრაობდა {seg}',
  'Sales of every {seg} on the market, month by month, with the most recent forecast we can check against what actually happened.':
    'ძარის ტიპი: {seg}. ბაზარზე ყველა ასეთი მანქანის გაყიდვები თვიდან თვემდე, უახლესი პროგნოზით, რომელიც რეალობას შეგვიძლია შევადაროთ.', // [native] // 9.2
  'needs {dep}':
    'საჭიროა {dep}',
  'The section above shows one month. This one shows the track record across every month we can test, which is the only fair way to judge a method.':
    'ზემოთ მოცემული სექცია ერთ თვეს აჩვენებს. ეს კი — მთელ ისტორიას ყველა თვეზე, რომლის შემოწმებაც შეგვიძლია, რაც მეთოდის შეფასების ერთადერთი სამართლიანი გზაა.',
  'Every method above assumes tomorrow resembles yesterday. This watches for the moment that stops being true — a tax change, an import ban — and shows how long it took to notice a shift we already know about.':
    'ზემოთ ყველა მეთოდი უშვებს, რომ ხვალ გუშინდელს დაემსგავსება. ეს კი აკვირდება მომენტს, როცა ეს აღარ მართლდება — გადასახადის ცვლილება, იმპორტის აკრძალვა — და აჩვენებს რამდენი დასჭირდა უკვე ცნობილი ცვლილების შემჩნევას.',

  // ---- model guide families, and the last templated notes
  'No model at all — a rule you could apply with a pencil. "Next month looks like this month." "This March looks like last March."':
    'საერთოდ არავითარი ფორმულა — წესი, რომელიც ფანქრითაც გამოგადგება. „მომდევნო თვე ამ თვეს დაემსგავსება.“ „ეს მარტი შარშანდელ მარტს დაემსგავსება.“',
  'Nothing. It just repeats something that already happened.':
    'არაფერს. უბრალოდ იმეორებს იმას, რაც უკვე მოხდა.',
  'They are the bar. A method that cannot beat "repeat last month" is not earning its electricity, and it is surprisingly common for complicated methods to lose to this.':
    'ესაა ზღვარი. მეთოდი, რომელიც „წინა თვის გამეორებას“ ვერ ჯობნის, თავის ელექტროენერგიასაც არ იმსახურებს — და გასაკვირად ხშირად რთული მეთოდები სწორედ ამას აგებენ.',
  'Blind to everything — a rule change, a new tax, a supply glut. It repeats the past until the past stops repeating.':
    'ბრმაა ყველაფრის მიმართ — წესის ცვლილება, ახალი გადასახადი, მიწოდების გადატვირთვა. იმეორებს წარსულს, სანამ წარსული მეორდება.',
  'Instant.':
    'მყისიერი.',
  'A formula fitted to this market\'s own history: a long-run trend, a repeating pattern through the year, and an allowance for how many cars are actually on the lot to be sold.':
    'ფორმულა, აგებული ამ ბაზრის საკუთარ ისტორიაზე: გრძელვადიანი ტრენდი, წლის განმავლობაში განმეორებადი ნიმუში და შესწორება იმაზე, რამდენი მანქანაა რეალურად მოედანზე გასაყიდად.',
  'From roughly four years of Rustavi sales — a few numbers estimated from our own data, and nothing else.':
    'რუსთავის დაახლოებით ოთხი წლის გაყიდვებიდან — რამდენიმე ციფრი, შეფასებული ჩვენივე მონაცემებზე, და მეტი არაფერი.',
  'Honest about how unsure it is, and every number it produces can be traced to a reason you can argue with. On this data it is currently the most accurate thing we have.':
    'პატიოსანია იმაში, რამდენად დარწმუნებული არ არის, და ყოველი მისი ციფრი მიზეზამდე მიიკვლევა, რომელსაც შეგიძლია შეედავო. ამ მონაცემებზე ამჟამად ყველაზე ზუსტია, რაც გვაქვს.',
  'It can only express the shapes the formula allows. It cannot notice something genuinely new in the way a person reading the news would.':
    'მხოლოდ იმ ფორმებს გამოხატავს, რასაც ფორმულა უშვებს. ვერ შეამჩნევს რეალურად ახალს ისე, როგორც ამას ახალი ამბების მკითხველი შეამჩნევდა.',
  'Seconds on any computer.':
    'წამები ნებისმიერ კომპიუტერზე.',
  'Hundreds of small decision trees, each correcting the last one\'s mistakes. It is given the recent history, the time of year and how full the lot is, and finds patterns across every car type at once.':
    'ასობით პატარა გადაწყვეტილების ხე, თითოეული წინას შეცდომებს ასწორებს. ეძლევა ბოლო ისტორია, წლის დრო და რამდენად სავსეა მოედანი, და პოულობს ნიმუშებს ყველა ტიპის მანქანაზე ერთდროულად.',
  'From our data, all models pooled together, so a rare car borrows what was learned from common ones.':
    'ჩვენი მონაცემებიდან, ყველა მოდელი ერთად აღებული, ასე რომ იშვიათი მანქანა სესხულობს იმას, რაც გავრცელებულებზე ისწავლა.',
  'Finds combinations a formula would miss — for instance that a full lot in winter behaves differently from a full lot in summer.':
    'პოულობს კომბინაციებს, რომლებსაც ფორმულა გამოტოვებდა — მაგალითად, რომ ზამთარში სავსე მოედანი სხვაგვარად იქცევა, ვიდრე ზაფხულში სავსე.',
  'Needs a reasonable amount of data per car, and it will happily learn a pattern that was a coincidence. It also cannot say why in a sentence.':
    'სჭირდება საკმარისი მონაცემი თითო მანქანაზე და სიამოვნებით ისწავლის ნიმუშს, რომელიც უბრალო დამთხვევა იყო. ასევე ვერ გეტყვის „რატომ“ ერთი წინადადებით.',
  'A few minutes.':
    'რამდენიმე წუთი.',
  'Networks built for forecasting — N-HiTS, N-BEATS, PatchTST, TFT, LSTM. One network is trained across every car type at once and then asked about each in turn.':
    'პროგნოზირებისთვის აგებული ქსელები — N-HiTS, N-BEATS, PatchTST, TFT, LSTM. ერთი ქსელი ივარჯიშებს ყველა ტიპის მანქანაზე ერთდროულად და შემდეგ თითოეულზე ცალ-ცალკე ეკითხებიან.',
  'From our data. These are the only AI models here that learn anything about Rustavi specifically rather than arriving already trained.':
    'ჩვენი მონაცემებიდან. ესაა ერთადერთი AI მეთოდები აქ, რომლებიც კონკრეტულად რუსთავზე სწავლობენ და არა უკვე გაწვრთნილები მოდიან.',
  'They can represent shapes no formula can, and they get better with more history. Of the AI options, these are the ones most likely to be worth it here, and they are also the cheapest to try.':
    'შეუძლიათ გამოხატონ ფორმები, რომლებსაც ვერცერთი ფორმულა ვერ გამოხატავს, და უმჯობესდებიან მეტი ისტორიით. AI ვარიანტებიდან სწორედ ესენია ყველაზე სავარაუდოდ ღირებული აქ, და ამასთან ყველაზე იაფიც საცდელად.',
  'Our panel is about 700 car types with roughly 50 months each. That is small for a neural network; there is a real chance they simply memorise the past four years, including the 2022 disruption, and forecast worse than the formula.':
    'ჩვენი პანელი დაახლოებით 700 ტიპის მანქანაა, თითოზე დაახლოებით 50 თვით. ნეირონული ქსელისთვის ეს ცოტაა; რეალური შანსია, რომ უბრალოდ დაიმახსოვრონ ბოლო ოთხი წელი, 2022 წლის რღვევის ჩათვლით, და ფორმულაზე უარესად იპროგნოზონ.',
  'Minutes on a normal computer, seconds on a graphics card.':
    'წუთები ჩვეულებრივ კომპიუტერზე, წამები ვიდეობარათზე.',
  'Large models — Chronos and TimesFM — trained by Amazon and Google on enormous collections of unrelated time series: electricity demand, web traffic, weather, retail. They have never seen a car market.':
    'დიდი AI მეთოდები — Chronos და TimesFM — გაწვრთნილი Amazon-ისა და Google-ის მიერ უამრავ დაუკავშირებელ დროით მწკრივზე: ელექტროენერგიის მოთხოვნა, ვებტრაფიკი, ამინდი, საცალო ვაჭრობა. მანქანების ბაზარი მათ არასდროს უნახავთ.',
  'Nothing from us. You hand over the recent history and they continue it, the way a language model continues a sentence. No training step at all.':
    'ჩვენგან არაფერს. გადასცემ ბოლო ისტორიას და ისინი აგრძელებენ მას, როგორც ენობრივი მოდელი აგრძელებს წინადადებას. ვარჯიშის ეტაპი საერთოდ არ არის.',
  'Nothing to fit, so nothing to overfit. Where a car type has too little history to estimate anything, a model that already knows what "a series that dips every winter" looks like can still say something sensible.':
    'არაფერია მოსარგები, ამიტომ არაფერია გადასარგები. სადაც მანქანის ტიპს ძალიან მცირე ისტორია აქვს, მეთოდი, რომელმაც უკვე იცის როგორ გამოიყურება „მწკრივი, რომელიც ყოველ ზამთარს ეცემა“, მაინც იტყვის რაღაც აზრიანს.',
  'They see two columns of numbers and nothing else — not the make, not the mileage, not the customs rules. And they are built for long, frequent series; ours are short and monthly, which is their weakest case. Recorded before running them: we expect these to lose to the statistics here, and being wrong about that would be worth knowing.':
    'ისინი ხედავენ ორ სვეტს ციფრებს და მეტს არაფერს — არც მარკას, არც გარბენს, არც საბაჟო წესებს. ამასთან, აგებულია გრძელ და ხშირ მწკრივებზე; ჩვენი კი მოკლე და თვიურია, რაც მათი ყველაზე სუსტი შემთხვევაა. ჩაწერილია გაშვებამდე: ველოდებით, რომ აქ სტატისტიკას წააგებენ — და თუ ამაში ვცდებით, ესეც ღირს ცოდნად.',
  'Downloads a few hundred megabytes, then minutes on a graphics card or about an hour on a processor.':
    'ჩამოტვირთავს რამდენიმე ასეულ მეგაბაიტს, შემდეგ წუთები ვიდეობარათზე ან დაახლოებით საათი პროცესორზე.',
  'An outside AI service, or a language model running on our own server, shown the recent numbers in words and asked for a forecast — and, more usefully, asked which registered event explains a change in the market.':
    'გარე AI სერვისი ან ენობრივი მოდელი, ჩვენსავე სერვერზე გაშვებული, რომელსაც ბოლო ციფრებს სიტყვებით ვაჩვენებთ და პროგნოზს ვთხოვთ — და, უფრო სასარგებლოდ, ვეკითხებით რომელი დარეგისტრირებული მოვლენა ხსნის ბაზრის ცვლილებას.', // [native]
  'Nothing from us. It reasons over what it is shown in the moment.':
    'ჩვენგან არაფერს. მსჯელობს იმაზე, რასაც მოცემულ მომენტში აჩვენებენ.',
  'The one job here it is clearly better at than statistics: reading a tariff change or an import ban out of the event register and saying whether it explains what the numbers did. Statistics can detect that something broke; it cannot read the news.':
    'ერთი საქმე, რომელშიც ის აშკარად სჯობს სტატისტიკას: მოვლენების რეესტრიდან ტარიფის ცვლილების ან იმპორტის აკრძალვის ამოკითხვა და იმის თქმა, ხსნის თუ არა ის ციფრების ქცევას. სტატისტიკას შეუძლია დააფიქსიროს, რომ რაღაც გატყდა; ახალი ამბების წაკითხვა — ვერა.',
  'As a forecaster of numbers it is the weakest option and the most expensive per answer. It can also produce a confident, fluent, wrong explanation, which is worse than no explanation.':
    'ციფრების პროგნოზისტად ის ყველაზე სუსტი ვარიანტია და ყველაზე ძვირი თითო პასუხზე. ასევე შეუძლია გამოსცეს თავდაჯერებული, გამართული და მცდარი ახსნა, რაც უარესია, ვიდრე ახსნის არარსებობა.',
  'Cents per answer through an API, or a 24 GB graphics card to run in-house.':
    'ცენტები თითო პასუხზე API-ით, ან 24 GB ვიდეობარათი ადგილზე გასაშვებად.',

  // ---- final pass: everything the unwrapped-prose check surfaced
  'chance of rising':
    'ზრდის შანსი',
  'The most you can pay at auction and still make your money. Start from what the car should sell for, take off what the price engine’s formula counts (landed cost, repair and its contingency, margin and risk buffer), and what is left is the bid. The holding cost is shown separately and not taken off.':
    'მაქსიმუმი, რისი გადახდაც შეგიძლიათ აუქციონზე ისე, რომ მაინც გამოიმუშაოთ. დაიწყეთ იქიდან, რა უნდა დაჯდეს მანქანა, გამოაკელით ის, რასაც ფასის ფორმულა ითვლის (ჩამოტანის ხარჯი, შეკეთება და მისი რეზერვი, მარჟა და უსაფრთხოების მარაგი), და რაც დარჩება — ესაა მაქსიმალური ფასი აუქციონზე. შენახვის ხარჯი ცალკე ჩანს და არ აკლდება.', // [native] 8.3
  'Why this number':
    'რატომ ეს ციფრი',
  'Worked out with':
    'გამოთვლილია მეთოდით',
  'what pushed the number up or down':
    'რამ ასწია ან ჩამოწია ციფრი',
  'The chain above is the same answer, in full.':
    'ზემოთ მოცემული ჯაჭვი იგივე პასუხია, სრულად.',
  'Every forecast on this site comes from one of the methods below. They are listed in order of how much they assume: the first assumes almost nothing, the last assumes a great deal. More complicated is not better — on this data the simplest statistics are currently winning, and the page exists partly to show you that rather than claim otherwise.':
    'ამ საიტზე ყველა პროგნოზი ქვემოთ ჩამოთვლილი მეთოდებიდან მოდის. დალაგებულია იმის მიხედვით, რამდენს უშვებენ: პირველი თითქმის არაფერს, ბოლო — ძალიან ბევრს. უფრო რთული არ ნიშნავს უკეთესს — ამ მონაცემებზე ამჟამად ყველაზე მარტივი სტატისტიკა იგებს, და ეს გვერდი ნაწილობრივ იმისთვისაა, რომ ეს გაჩვენოთ და არა საწინააღმდეგო გამოგვეცხადებინა.',
  'None of the AI models has run here yet. They are built and ready, but their libraries are not installed on this machine — training them needs the server, not a laptop. Everything you see scored on the other tabs comes from the simple rules, the statistics and the machine-learning model. The AI rows below are marked accordingly, and that marking is read from the server, so it cannot go stale.':
    'არცერთი AI მეთოდი ჯერ არ გაშვებულა აქ. ისინი აგებული და მზადაა, მაგრამ მათი ბიბლიოთეკები ამ კომპიუტერზე დაყენებული არ არის — მათ გასაწვრთნელად სერვერია საჭირო და არა ლეპტოპი. ყველაფერი, რასაც სხვა ჩანართებზე შეფასებულს ხედავთ, მარტივი წესებიდან, სტატისტიკიდან და მანქანური სწავლების მეთოდიდან მოდის. ქვემოთ AI-ის რიგები შესაბამისად არის მონიშნული და ეს ნიშნული სერვერიდან იკითხება, ამიტომ ვერ მოძველდება.',
  'Market pressure is the only forward-looking signal about supply — a surge in purchases shows up as a glut of listings about five months later. It raises a flag and changes no price, because the weight stays zero until roughly fifteen high-pressure episodes exist to test it against. Shipping it as a flag now is what lets that evidence build.':
    'საბაზრო წნეხი ერთადერთი წინმსწრები სიგნალია მიწოდებაზე — შესყიდვების მკვეთრი ზრდა დაახლოებით ხუთ თვეში განცხადებების გადატვირთვად ჩნდება. ის ნიშანს სვამს და ფასს არ ცვლის, რადგან წონა ნულად რჩება, სანამ დაახლოებით თხუთმეტი მაღალი წნეხის ეპიზოდი არ დაგროვდება შესამოწმებლად. სწორედ ნიშნის სახით მისი გაშვება იძლევა ამ მტკიცებულების დაგროვების საშუალებას.',
  'External events widen the range on one side and leave the centre alone. We know an event happened and which direction it pushes; we do not know the size. Widening says that. Moving the centre would be inventing a magnitude.':
    'გარე მოვლენები დიაპაზონს ერთი მხრიდან აფართოებს და ცენტრს არ ეხება. ვიცით, რომ მოვლენა მოხდა და რომელი მიმართულებით წევს; მისი სიდიდე არ ვიცით. გაფართოება სწორედ ამას ამბობს. ცენტრის გადაწევა სიდიდის გამოგონება იქნებოდა.',
  'of those still listed at 90 days, share that still sell':
    '90 დღეზე ჯერ კიდევ გამოტანილთაგან, რა წილი მაინც იყიდება',
  'typical discount off the asking price':
    'ტიპური ფასდაკლება მოთხოვნილ ფასზე',
  'Raising the asking price does not raise the final sale price — it only extends the wait. Overpriced listings sit longer and then sell at the same market price. Folding time-to-sell into the price would hide exactly that.':
    'მოთხოვნილი ფასის აწევა საბოლოო გასაყიდ ფასს არ ზრდის — მხოლოდ ლოდინს ახანგრძლივებს. გადაფასებული განცხადებები დიდხანს დგას და მერე იმავე საბაზრო ფასად იყიდება. გაყიდვის ვადის ფასში ჩაკეცვა სწორედ ამას დამალავდა.',
  'buying rate vs its own normal':
    'შესყიდვის ტემპი საკუთარ ნორმასთან',
  'bought in the last 6 months':
    'ნაყიდია ბოლო 6 თვეში',
  'a normal 6 months would be':
    'ნორმალური 6 თვე იქნებოდა',
  'actual was flat — not scored':
    'რეალურად უცვლელი იყო — არ შეფასებულა',
  'About 380 models average under one sale a month and carry roughly 10% of the market between them. A monthly trend for one of those is noise wearing a confident font, so the trend call is made at body-type level and estimation stays per model.':
    'დაახლოებით 380 მოდელს თვეში ერთ გაყიდვაზე ნაკლები საშუალო აქვს და ერთად ბაზრის დაახლოებით 10%-ს იკავებს. ერთი ასეთისთვის თვიური ტრენდი თავდაჯერებულ შრიფტში ჩაცმული ხმაურია, ამიტომ ტრენდი ძარის ტიპის დონეზე განისაზღვრება, შეფასება კი მოდელზე რჩება.',
  'The panel is rebuilt as it stood at the origin: a sale dated after that month is treated as an open listing of unknown outcome, so the model cannot see its own future. That censoring is tested, not assumed — the panel is rebuilt from scratch at three origins and compared cell for cell against the slice used here.':
    'პანელი ისეთად აღდგება, როგორიც საწყის მომენტში იყო: იმ თვის შემდეგ დათარიღებული გაყიდვა განიხილება როგორც ღია განცხადება უცნობი შედეგით, ასე რომ მეთოდი მომავალს ვერ ხედავს. ეს ცენზურირება შემოწმებულია და არა ნავარაუდევი — პანელი სამ საწყის წერტილში ნულიდან აღდგება და უჯრედ-უჯრედ ედარება აქ გამოყენებულ ჭრილს.',
  'Bands are the 50% and 80% intervals of 500 sampled paths, not a formula around a point forecast. Scoring uses CRPS and pinball loss; interval coverage is reported but never used as a gate, because a gate on coverage can be passed by widening the interval.':
    'ზოლები 500 შერჩეული ტრაექტორიის 50% და 80% ინტერვალებია და არა ფორმულა წერტილოვანი პროგნოზის გარშემო. შეფასება იყენებს CRPS-სა და pinball loss-ს; ინტერვალის დაფარვა ჩანს, მაგრამ არასდროს გამოიყენება ზღვრად, რადგან დაფარვის ზღვარი ინტერვალის გაფართოებით მარტივად გადალახვადია.',
  'This is why error does not grow with horizon here, which surprised us: month four scores about the same as month one for the better approaches, while models that extrapolate the recent level degrade by about 60%.':
    'სწორედ ამიტომ არ იზრდება აქ ცდომილება ჰორიზონტთან ერთად, რამაც ჩვენც გაგვაკვირვა: მეოთხე თვე უკეთესი მეთოდებისთვის დაახლოებით ისევე ფასდება, როგორც პირველი, მაშინ როცა ბოლო დონის ექსტრაპოლაციის მეთოდები დაახლოებით 60%-ით უარესდება.',
  'CRPS scores the whole predicted distribution against the single number that happened. It rewards being right and being appropriately unsure, and unlike a coverage count it gets worse when you widen a distribution that was already right.':
    'CRPS მთელ ნაწინასწარმეტყველებ განაწილებას აფასებს იმ ერთადერთ ციფრთან, რაც მოხდა. ის აჯილდოებს როგორც სიზუსტეს, ისე შესაბამის გაურკვევლობას, და დაფარვის დათვლისგან განსხვავებით უარესდება, როცა უკვე სწორ განაწილებას აფართოებ.',
  'MASE and WAPE are also shown because they are easier to read. Monthly counts hit zero often enough that MAPE is useless here.':
    'MASE და WAPE ასევე ნაჩვენებია, რადგან მათი წაკითხვა ადვილია. თვიური რაოდენობები საკმარისად ხშირად ეცემა ნულამდე, რომ MAPE აქ უსარგებლოა.',
  'This run predates stored trajectories — rerun the backtest to draw the fan.':
    'ეს გაშვება ტრაექტორიების შენახვამდეა — გაუშვი backtest ხელახლა, რომ მარაო დაიხატოს.',
  'forecast made here':
    'აქ გაკეთდა პროგნოზი',

  // ---- interpolated and variable-held strings
  'We start from what cars like this actually sold for, then apply {n} adjustments in turn. Each line shows what it changed and why, so you can disagree with any single step.':
    'ვიწყებთ იქიდან, რა ფასად იყიდებოდა რეალურად ასეთი მანქანები, შემდეგ კი რიგრიგობით ვიყენებთ {n} შესწორებას. ყოველი ხაზი აჩვენებს რა შეიცვალა და რატომ, ასე რომ ნებისმიერ ცალკეულ ნაბიჯს შეგიძლია შეედავო.',
  'Carried over + newly listed = available. What does not sell moves right.':
    'გადმოტანილი + ახლად გამოტანილი = ხელმისაწვდომი. რაც არ იყიდება, მარჯვნივ გადადის.',
  'This run did not record listings, so the first month is shown undivided.':
    'ამ გაშვებაში განცხადებები არ ჩაწერილა, ამიტომ პირველი თვე დაუყოფლადაა ნაჩვენები.',

  // ---- method hints and the explanation header
  'Worked out with {method}, using everything known as of {date}. Every line below comes from the calculation itself — nothing here is written after the fact.':
    'მეთოდი: {method}. გამოთვლაში გამოყენებულია ყველაფერი, რაც ცნობილი იყო ამ თარიღისთვის: {date}. ქვემოთ ყოველი ხაზი თავად გამოთვლიდან მოდის — აქ არაფერია შემდეგ მიწერილი.', // [native] 9.2
  'Combines "trend + season" and "same month last year", leaning on whichever has been more reliable lately.':
    'აერთიანებს „ტრენდი + სეზონს“ და „იგივე თვე შარშანს“, და ეყრდნობა იმას, რომელიც ბოლო დროს უფრო საიმედო იყო.',
  'Combines "trend + season" and "same month last year" in equal measure. This is currently the most accurate method here.':
    'აერთიანებს „ტრენდი + სეზონს“ და „იგივე თვე შარშანს“ თანაბრად. ამჟამად ესაა აქ ყველაზე ზუსტი მეთოდი.',
  'Fits the long-run trend and the time of year, allowing for how many cars are on the lot.':
    'არგებს გრძელვადიან ტრენდსა და წლის დროს, იმის გათვალისწინებით რამდენი მანქანაა მოედანზე.',
  'Assumes this month will look like the same month a year ago.':
    'უშვებს, რომ ეს თვე შარშანდელ იმავე თვეს დაემსგავსება.',
  'Assumes next month looks like last month. The bar everything else must beat.':
    'უშვებს, რომ მომდევნო თვე წინა თვეს დაემსგავსება. ზღვარი, რომელსაც ყველა დანარჩენმა უნდა აჯობოს.',
  'Averages the last three months.':
    'საშუალოს იღებს ბოლო სამ თვეზე.',
  'Averages the last six months.':
    'საშუალოს იღებს ბოლო ექვს თვეზე.',
  'Models how likely each car is to sell based on how long it has been listed.':
    'აფასებს რამდენად სავარაუდოა თითოეული მანქანის გაყიდვა იმის მიხედვით, რამდენი ხანია გამოტანილი.',
  'A tree-based model that learns patterns across every car type at once.':
    'ხეებზე დაფუძნებული მეთოდი, რომელიც ნიმუშებს ყველა ტიპის მანქანაზე ერთდროულად სწავლობს.',

  // ---- chain panel
  'The typical car of the last six months — {n} sales at {km} km, model year {yr}.':
    'ბოლო ექვსი თვის ტიპური მანქანა — {n} გაყიდვა, {km} კმ, გამოშვების წელი {yr}.',
  'The typical car of the last six months.':
    'ბოლო ექვსი თვის ტიპური მანქანა.',
  'base':
    'საბაზისო',

  // ---- short method names for chart labels
  'blend': 'ნაზავი',
  'blend (weighted)': 'ნაზავი (აწონილი)',
  'trend + season': 'ტრენდი + სეზონი',
  'last year': 'შარშან',
  'last month': 'წინა თვე',
  '3-mo average': '3-თვიანი საშუალო',
  '6-mo average': '6-თვიანი საშუალო',
  'time on lot': 'დრო მოედანზე',
  'machine learning': 'მანქანური სწავლება',

  'Worked out the same way as the sales forecast on the other tabs, so the two cannot tell you different things about this car.':
    'გამოთვლილია ისევე, როგორც გაყიდვების პროგნოზი სხვა ჩანართებზე, ასე რომ ორივე ამ მანქანაზე ერთსა და იმავეს გეტყვის.',

  'the two are level on this month': 'ამ თვეზე ორივე თანაბარია',
  '{m} did better on this month': '{m} ამ თვეზე უკეთესი აღმოჩნდა',

  // ---- states
  'loading': 'იტვირთება',
  'choose a car': 'აირჩიეთ მანქანა',
  'Explain this in plain words': 'ამიხსენი მარტივი სიტყვებით',

  // ---- emerging-trend panel (features/emerging/*, App.tsx tab)
  'What is starting to move':
    'რა იწყებს მოძრაობას',
  'How careful should this be?':
    'რამდენად ფრთხილი უნდა იყოს?',
  'setting':
    'პარამეტრი',
  'kind of car':
    'მანქანის ტიპი',
  'all new and returning':
    'ყველა ახალი და დაბრუნებული',
  'loose':
    'თავისუფალი',
  'balanced':
    'დაბალანსებული',
  'tight':
    'მკაცრი',
  'A watchlist. Each model is judged on its own, so with this many models checked, a few will look unusual every month purely by chance — the number below says how many. Use it to decide what to watch, not what to buy.':
    'სათვალყურო სია. თითოეული მოდელი ცალკე ფასდება, ამიტომ ამდენი შემოწმებული მოდელიდან ყოველთვე რამდენიმე უბრალოდ შემთხვევით გამოიყურება უჩვეულოდ — ქვემოთ მოცემული რიცხვი გეუბნება რამდენი. გამოიყენე იმის გადასაწყვეტად, რას ადევნო თვალი, და არა იმის, რა იყიდო.',
  'The bar is raised to account for how many models were checked, so a model has to stand out from the whole month, not just from its own price group. About one in ten of what survives is still noise.':
    'ზღვარი აწეულია იმის გათვალისწინებით, რამდენი მოდელი შემოწმდა, ამიტომ მოდელი მთელ თვეს უნდა გამოეყოს და არა მხოლოდ თავის ფასის ჯგუფს. დარჩენილიდან დაახლოებით ერთი ათიდან მაინც ხმაურია.',
  'Only what would survive being wrong about nineteen times out of twenty, and only models with real sales behind them. Real trends will be missed at this setting — that is what it is for.':
    'მხოლოდ ის, რაც ოცჯერადან დაახლოებით ცხრამეტჯერ გაუძლებს შეცდომას, და მხოლოდ ის მოდელები, რომელთა უკან რეალური გაყიდვებია. ამ პარამეტრზე ნამდვილი ტენდენციები გამოგრჩება — სწორედ ამისთვისაა.',
  'models checked':
    'შემოწმებული მოდელი',
  'look unusual':
    'უჩვეულოდ გამოიყურება',
  'Nothing stands out this month':
    'ამ თვეში არაფერი გამოირჩევა',
  '{n} recent arrivals had enough sales to test, and none of them beat cars of their own price by more than luck would explain. That is a real answer, not a missing one — most months in a steady market look like this.':
    '{n} ახლად გაჩენილ მოდელს საკმარისი გაყიდვა ჰქონდა შესამოწმებლად, და არცერთმა არ გადააჭარბა თავისი ფასის მანქანებს იმაზე მეტად, ვიდრე იღბალი ახსნიდა. ეს ნამდვილი პასუხია და არა ნაკლული — მდგრად ბაზარზე თვეების უმეტესობა ასე გამოიყურება.',
  'Worth a look':
    'ღირს ნახვა',
  'The closest calls':
    'ყველაზე საცილობელი შემთხვევები',
  'Sorted by how unusual they looked. None of these cleared the bar, but the ones at the top came nearest.':
    'დალაგებულია იმის მიხედვით, რამდენად უჩვეულოდ გამოიყურებოდნენ. არცერთმა არ გადალახა ზღვარი, მაგრამ თავში მყოფები ყველაზე ახლოს მივიდნენ.',
  'hide':
    'დამალვა',
  'but':
    'მაგრამ',
  'not in our model list':
    'არ არის ჩვენს მოდელების სიაში',
  'Our model list does not break this car into generations, so we cannot tell an old one from a new one by name alone.':
    'ჩვენი მოდელების სია ამ მანქანას თაობებად არ ყოფს, ამიტომ მხოლოდ სახელით ვერ გავარჩევთ ძველს ახლისგან.',
  'never carried before':
    'აქამდე არასდროს გვქონია',
  'This market has not had this model at all until the past year.':
    'ამ ბაზარზე ეს მოდელი ბოლო წლამდე საერთოდ არ ყოფილა.',
  'new shape of a familiar car':
    'ნაცნობი მანქანის ახალი ძარა',
  'We have carried this model for years, but not this body.':
    'ეს მოდელი წლებია გვაქვს, მაგრამ ეს ძარა არა.',
  'back after a long absence':
    'დაბრუნდა ხანგრძლივი პაუზის შემდეგ',
  'Carried before, then nobody brought one for two years or more. Usually a price change made an old car worth importing again.':
    'ადრე გვქონდა, მერე ორი წელი ან მეტი ხნის განმავლობაში არავის ჩამოუყვანია. ჩვეულებრივ ფასის ცვლილებამ ძველი მანქანის ჩამოტანა ისევ გაამართლა.',
  'a regular':
    'მუდმივი',
  'Neither new nor returning — here as a comparison.':
    'არც ახალი და არც დაბრუნებული — აქ შედარებისთვისაა.',
  'how early this trend is':
    'რამდენად ადრეულია ეს ტენდენცია',
  'Being bought':
    'იყიდება აუქციონზე',
  'Purchases are running high. The cars are still on a ship — about five months before they can sell here.':
    'შესყიდვები მაღალია. მანქანები ჯერ გემზეა — დაახლოებით ხუთი თვეა, სანამ აქ გაიყიდება.',
  'Selling fast':
    'სწრაფად იყიდება',
  'The ones that arrived are clearing quicker than cars of their price. Two to four months before it shows in volume.':
    'ჩამოსულები თავისი ფასის მანქანებზე სწრაფად იყიდება. ორიდან ოთხ თვემდე, სანამ მოცულობაში გამოჩნდება.',
  'Volume growing':
    'მოცულობა იზრდება',
  'There are simply more of them each month. By now anyone watching the numbers can see it.':
    'უბრალოდ ყოველთვე უფრო მეტია. ამ დროისთვის ციფრებს რომ ადევნებ თვალს, უკვე ხედავ.',
  'listings':
    'განცხადება',
  'still on the lot':
    'ჯერ კიდევ მოედანზეა',
  'sellers':
    'გამყიდველი',
  'should have':
    'უნდა გაყიდულიყო',
  'what happened':
    'რა მოხდა',
  'cars that sold':
    'მანქანები, რომლებიც გაიყიდა',
  '{o} sold where {e} were expected':
    '{o} გაიყიდა, სადაც {e} იყო მოსალოდნელი',
  'All of it at once':
    'ყველაფერი ერთდროულად',
  'Three ways a car can be new, at three levels of caution. Each cell is how many models were flagged out of how many had enough sales to check, with a rough count of how many of those would look that way by chance.':
    'სამი გზა, რომლითაც მანქანა შეიძლება ახალი იყოს, სიფრთხილის სამ დონეზე. თითოეული უჯრა გვიჩვენებს, რამდენი მოდელი მოინიშნა იმათგან, ვისაც საკმარისი გაყიდვა ჰქონდა შესამოწმებლად, და დაახლოებით რამდენი მათგანი გამოიყურებოდა ასე შემთხვევით.',
  'none to check':
    'შესამოწმებელი არაფერია',
  'of':
    'სულ',
  'by chance':
    'შემთხვევით',
  'An empty row is a real answer: those cars were checked and none of them stood out. A row saying “none to check” means something different — there were no cars of that kind with enough sales behind them yet.':
    'ცარიელი მწკრივი ნამდვილი პასუხია: ეს მანქანები შემოწმდა და არცერთი არ გამოირჩა. მწკრივი, რომელზეც წერია „შესამოწმებელი არაფერია“, სხვა რამეს ნიშნავს — ამ ტიპის მანქანებს ჯერ საკმარისი გაყიდვა არ ჰქონდათ.',
  'the trend scan':
    'ტენდენციების სკანირება',
  'How a car gets onto this list':
    'როგორ ხვდება მანქანა ამ სიაში',
  'Every listing of a model is compared against how fast cars of the same price sold in the very same months. Cars still sitting on the lot count too: they are evidence that the model is not fast, and leaving them out would make every model look quick.':
    'მოდელის ყოველი განცხადება ედარება იმას, თუ რამდენად სწრაფად იყიდებოდა იმავე ფასის მანქანები ზუსტად იმავე თვეებში. მოედანზე ჯერ კიდევ მდგარი მანქანებიც ითვლება: ისინი მტკიცებულებაა, რომ მოდელი სწრაფი არაა, და მათი გამოტოვება ყველა მოდელს სწრაფად აჩვენებდა.',
  'Selling fast is not enough on its own, because a car sells fast when someone wants it and also when it is cheap. So the discount from the asking price is checked against the same group of cars. A model that is fast only because it is being cleared out is named as that rather than listed as a trend.':
    'სწრაფად გაყიდვა თავისთავად საკმარისი არაა, რადგან მანქანა სწრაფად იყიდება მაშინაც, როცა მოთხოვნადია, და მაშინაც, როცა იაფია. ამიტომ მოთხოვნილ ფასზე ფასდაკლება მოწმდება იმავე ჯგუფის მანქანებთან. მოდელი, რომელიც სწრაფია მხოლოდ იმიტომ, რომ მარაგს ათავისუფლებენ, სწორედ ასე იწოდება და არა ტენდენციად.',
  'Because hundreds of models are checked every month, the bar is raised to keep the share of wrong answers at the level the setting names. That is why a model can look striking on its own and still not appear: with enough models, striking happens.':
    'რადგან ყოველთვე ასობით მოდელი მოწმდება, ზღვარი აწეულია, რომ არასწორი პასუხების წილი პარამეტრით დასახელებულ დონეზე დარჩეს. სწორედ ამიტომ შეიძლება მოდელი ცალკე აღებული შთამბეჭდავად გამოიყურებოდეს და მაინც არ გამოჩნდეს: საკმარისი რაოდენობის მოდელზე შთამბეჭდავი ხდება.',
  'Two cars of the same price do not sell at the same speed even when nothing is happening — measured across this market, models vary by about a fifth around their price group. The bar allows for that, so a model has to stand out from the spread between models, not merely from the average of them.':
    'იმავე ფასის ორი მანქანა ერთნაირი სიჩქარით არ იყიდება მაშინაც კი, როცა არაფერი ხდება — ამ ბაზარზე გაზომვით, მოდელები თავისი ფასის ჯგუფის გარშემო დაახლოებით მეხუთედით განსხვავდებიან. ზღვარი ამას ითვალისწინებს, ამიტომ მოდელი მოდელებს შორის გაფანტულობას უნდა გამოეყოს და არა უბრალოდ მათ საშუალოს.',

  // ---- unit view: the segment-grain fallback
  'This set of market data has not been checked at body-type level yet, so there is no trend to show for this car’s body type. The price and time-to-sell figures above are unaffected.':
    'ეს საბაზრო მონაცემები ჯერ არ შემოწმებულა ძარის ტიპის დონეზე, ამიტომ ამ მანქანის ძარის ტიპისთვის ტენდენციას ვერ გაჩვენებთ. ზემოთ მოცემული ფასი და გაყიდვის ვადა ამაზე არ არის დამოკიდებული.',
  'We do not have a body type recorded for this model, and the trend is measured per body type.':
    'ამ მოდელისთვის ძარის ტიპი არ გვაქვს აღრიცხული, ხოლო ტენდენცია ძარის ტიპის მიხედვით იზომება.',

  // ---- emerging-trend panel: the track record
  'How well has this worked so far?':
    'რამდენად კარგად იმუშავა აქამდე?',
  'We could not score those flags. All of them fall in the last four months of the data, and judging whether a trend materialised needs nine months of what happened next. That window has not happened yet, so there is no success rate to show — not a bad one, none at all.':
    'ამ მონიშვნების შეფასება ვერ მოხერხდა. ყველა მათგანი მონაცემების ბოლო ოთხ თვეში ხვდება, ხოლო იმის შესაფასებლად, ახდა თუ არა ტენდენცია, საჭიროა მომდევნო ცხრა თვე. ეს პერიოდი ჯერ არ დამდგარა, ამიტომ საჩვენებელი წარმატების მაჩვენებელი არ არსებობს — არც ცუდი, არამედ საერთოდ არანაირი.',
  'The assumption underneath all of this':
    'დაშვება, რომელსაც ეს ყველაფერი ეყრდნობა',
  'This page only makes sense if selling fast now comes before selling more later. We tested exactly that, across every model checked rather than only the flagged ones, so there were hundreds of observations instead of four.':
    'ამ გვერდს აზრი მხოლოდ მაშინ აქვს, თუ ახლა სწრაფად გაყიდვა წინ უსწრებს მოგვიანებით მეტის გაყიდვას. ზუსტად ეს შევამოწმეთ ყველა შემოწმებულ მოდელზე და არა მხოლოდ მონიშნულებზე, ამიტომ ოთხის ნაცვლად ასობით დაკვირვება გვქონდა.',
  'later growth, fastest-selling third':
    'შემდგომი ზრდა, ყველაზე სწრაფად გაყიდვადი მესამედი',
  'later growth, slowest-selling third':
    'შემდგომი ზრდა, ყველაზე ნელა გაყიდვადი მესამედი',
  'model-months compared':
    'შედარებული მოდელი-თვე',
  'That difference is too small to tell apart from chance. So the link this page depends on is not visible in our own data — which is not the same as it being untrue, because a few hundred observations cannot settle it either way. Treat what follows as a place to look, never as a reason to buy on its own.':
    'ეს სხვაობა იმდენად მცირეა, რომ შემთხვევითობისგან ვერ გავარჩევთ. ანუ კავშირი, რომელსაც ეს გვერდი ეყრდნობა, ჩვენს საკუთარ მონაცემებში არ ჩანს — რაც არ ნიშნავს, რომ ის მცდარია, რადგან რამდენიმე ასეული დაკვირვება ვერც ერთ მხარეს ვერ გადაწყვეტს საკითხს. ქვემოთ მოცემული აღიქვი როგორც ადგილი, სადაც უნდა დაიხედო, და არასოდეს როგორც ყიდვის საფუძველი.',
  'The faster-selling models did go on to grow more, by a margin larger than chance explains.':
    'უფრო სწრაფად გაყიდვადი მოდელები მართლაც უფრო გაიზარდა, იმაზე დიდი სხვაობით, ვიდრე შემთხვევითობა ხსნის.',
  'Nothing here is trained or learned. It is counts of cars and two standard statistical tests, which is why it can be re-run over past months at all. What that re-run showed is set out above, and it is not a good result.':
    'აქ არაფერია ნასწავლი ან გაწვრთნილი. ეს არის მანქანების დათვლა და ორი სტანდარტული სტატისტიკური ტესტი, სწორედ ამიტომ არის საერთოდ შესაძლებელი მისი ხელახლა გაშვება გასულ თვეებზე. რაც ამ ხელახალმა გაშვებამ აჩვენა, ზემოთაა მოცემული, და ეს კარგი შედეგი არ არის.',

  // ---- verdict words and chart units that sit inside JSX/SVG
  'mo': 'თვე',
  'Trend for this body type': 'ამ ძარის ტიპის ტენდენცია',
  'Everything else': 'ყველა დანარჩენი',

  // ---- price against time to sell
  'What asking more costs you in waiting':
    'რა გიჯდება მეტის მოთხოვნა ლოდინში',
  'The same car at a higher price still sells — it just sits longer. This is how much longer, for this car at this mileage and year.':
    'იგივე მანქანა მაღალ ფასადაც იყიდება — უბრალოდ დიდხანს დგას. აი, რამდენად დიდხანს, ამ მანქანისთვის, ამ გარბენითა და წლით.',
  'days to sell':
    'დღე გაყიდვამდე',
  'what you ask':
    'რას ითხოვ',
  'usual ask':
    'ჩვეულებრივი ფასი',
  'Why this is not simply \'dearer cars sell slower\'':
    'რატომ არ არის ეს უბრალოდ „ძვირი მანქანები ნელა იყიდება“',
  'Comparing dear cars with cheap ones would measure the cars, not the price. A car listed above its model’s usual price is usually a better car — cleaner, better history, better photographs — and the seller can see all of that. Done that way the numbers come out backwards, saying that asking more sells faster.':
    'ძვირი და იაფი მანქანების შედარება მანქანებს გაზომავდა და არა ფასს. მანქანა, რომელიც თავისი მოდელის ჩვეულებრივ ფასზე ძვირად არის გამოტანილი, ჩვეულებრივ უკეთესი მანქანაა — უფრო სუფთა, უკეთესი ისტორიით, უკეთესი ფოტოებით — და გამყიდველი ამ ყველაფერს ხედავს. ასე გაკეთებული გამოთვლა შებრუნებულ შედეგს იძლევა და ამბობს, რომ მეტის მოთხოვნა უფრო სწრაფად ყიდის.',
  'So the price effect here comes from {n} cars that were listed a second time at a different price. The car is the same car, so everything about it cancels and only the price moved. Cutting the ask by a tenth lifts the chance of selling from {a}% to about {b}%.':
    'ამიტომ აქ ფასის ეფექტი აღებულია {n} მანქანიდან, რომლებიც მეორედ სხვა ფასად გამოვიდა. მანქანა იგივე მანქანაა, ამიტომ მასზე ყველაფერი იკვეცება და მხოლოდ ფასი შეიცვალა. ფასის მეათედით შემცირება გაყიდვის შანსს {a}%-დან დაახლოებით {b}%-მდე ზრდის.',
  'It is still not an experiment. Someone who cuts a price may differ from someone who does not, in ways we cannot see. It is the best this data allows, and the direction is at least the right way round.':
    'ეს მაინც არ არის ექსპერიმენტი. ვინც ფასს ამცირებს, შეიძლება განსხვავდებოდეს იმისგან, ვინც არ ამცირებს, ისე, რომ ჩვენ ვერ ვხედავთ. ეს საუკეთესოა, რასაც ეს მონაცემები იძლევა, და მიმართულება ყოველ შემთხვევაში სწორია.',

  // ---- the trend card's statistics block
  'sold vs expected':
    'გაიყიდა მოსალოდნელის მიმართ',
  'vs':
    '/',
  'could be':
    'შესაძლოა',
  'all time':
    'მთელი პერიოდი',
  'sold of':
    'გაიყიდა, სულ',
  'comparison cars':
    'შესადარებელი მანქანა',
  'should have sold':
    'უნდა გაყიდულიყო',
  // A postposition cannot be glued to an interpolated phrase: '-თან' after
  // '...იმავე თვეებში' is not Georgian. A colon sidesteps the case entirely.
  'Compared against {cls}.':
    'შედარება: {cls}.',

  // ---- the AI comparison tab
  'Did the AI win?':
    'მოიგო თუ არა AI-მ?',
  'Did the AI models win?':
    'მოიგეს თუ არა AI მეთოდებმა?', // [native] 8.3 method
  'Every method, same months':
    'ყველა მეთოდი, ერთი და იგივე თვეები',
  'kind':
    'ტიპი',
  'overall error':
    'საერთო ცდომილება',
  // [native] 8.4 MASE / vs naive (was 'მარტივთან შედარებით'). Kept on one line with no
  // trailing comment, so backend tests/test_model_cards.py matches it against the registry.
  'against naive': 'ბოლო თვის გამეორებასთან შედარებით',
  'typical miss':
    'ტიპური აცდენა',
  'direction right':
    'მიმართულება სწორად',
  'statistical':
    'სტატისტიკური',
  'AI':
    'AI',
  'Why these months are not the months on the other tabs':
    'რატომ არ ემთხვევა ეს თვეები სხვა ჩანართების თვეებს',
  'A neural network here needs 28 months of history for every car before it can be trained at all: eighteen months to look back over, four to forecast, and six held aside so it can check itself. This market’s records begin in mid-2022, so for the earliest months there is simply not enough past to train on. The ordinary methods need far less and can be tested much further back.':
    'ნეირონულ ქსელს აქ ყოველი მანქანისთვის 28 თვის ისტორია სჭირდება, სანამ საერთოდ გაიწვრთნება: თვრამეტი თვე უკან გადასახედად, ოთხი პროგნოზისთვის და ექვსი გადანახული, რომ საკუთარი თავი შეამოწმოს. ამ ბაზრის ჩანაწერები 2022 წლის შუიდან იწყება, ამიტომ ყველაზე ადრეული თვეებისთვის უბრალოდ არ არსებობს საკმარისი წარსული. ჩვეულებრივ მეთოდებს გაცილებით ნაკლები სჭირდებათ და ბევრად უფრო შორს შეიძლება შემოწმდნენ.',
  'So this page rescores every method over the shorter window where the AI models can run, while the other tabs use the longer one. The numbers here are therefore not the same numbers as those tabs show, and reading across the two would be comparing different months.':
    'ამიტომ ეს გვერდი ყველა მეთოდს ხელახლა აფასებს იმ უფრო მოკლე პერიოდზე, სადაც AI მეთოდები მუშაობენ, ხოლო სხვა ჩანართები გრძელს იყენებენ. აქაური რიცხვები შესაბამისად არ ემთხვევა იმ ჩანართების რიცხვებს, და მათი ერთმანეთთან შედარება სხვადასხვა თვეების შედარება იქნებოდა.',
  'The AI models also only work car by car. Asked about the whole market or one body type there are too few separate histories for them to learn across, and they refuse to fit rather than pretending to.':
    'AI მეთოდები ასევე მხოლოდ ცალკეულ მანქანებზე მუშაობენ. მთელ ბაზარზე ან ერთ ძარის ტიპზე კითხვისას ძალიან ცოტა ცალკეული ისტორიაა, რომ მათ შორის ისწავლონ, და ისინი უარს ამბობენ აწყობაზე, ნაცვლად იმისა რომ თავი მოიკატუნონ.',
  'Nothing to compare yet on this set of market data.':
    'ამ საბაზრო მონაცემებზე ჯერ შესადარებელი არაფერია.',
  'The AI tier has not been scored here':
    'AI დონე აქ არ შეფასებულა',
  'The neural and pretrained models are built and registered, but this set of market data carries no scored results for them. They run on a separate machine with a graphics card; until that run is published here there is nothing to compare, and this page says so rather than showing an empty table.':
    'ნეირონული და წინასწარ გაწვრთნილი მეთოდები აწყობილი და დარეგისტრირებულია, მაგრამ ეს საბაზრო მონაცემები მათთვის შეფასებულ შედეგებს არ შეიცავს. ისინი ცალკე კომპიუტერზე, ვიდეობარათით მუშაობენ; სანამ ის გაშვება აქ არ გამოქვეყნდება, შესადარებელი არაფერია, და ეს გვერდი ამას ამბობს ცარიელი ცხრილის ჩვენების ნაცვლად.',
  'the AI results':
    'AI შედეგები',

  // ---- AI tab: four families
  'The neural networks did not win':
    'ნეირონულმა ქსელებმა ვერ მოიგეს',
  'The neural networks came first':
    'ნეირონული ქსელები პირველები აღმოჩნდნენ',
  'Every method below was scored on identical months, which is the only thing that makes the comparison mean anything.':
    'ქვემოთ ყველა მეთოდი ერთსა და იმავე თვეებზე შეფასდა, და მხოლოდ ეს ანიჭებს შედარებას აზრს.',
  'most accurate overall':
    'ყველაზე ზუსტი საერთოდ',
  'best neural network':
    'საუკეთესო ნეირონული ქსელი',
  '{n} of {m}':
    'ადგილი {n}, სულ {m}', // [native] // a rank (AiTab); 9.2: no suffix glued after {m} / {n}
  'simple rule':
    'მარტივი წესი',
  'neural network':
    'ნეირონული ქსელი',
  'The best neural network is {n}% less accurate than the winner. The training ran on a graphics card, all five models fitted, and they did not win.':
    'საუკეთესო ნეირონული ქსელი გამარჯვებულზე {n}%-ით ნაკლებად ზუსტია. წვრთნა ვიდეობარათზე შესრულდა, ხუთივე ქსელი გაიწვრთნა, და მათ ვერ მოიგეს.',
  'It is also worse than simply repeating last month’s sales, which scores {n}.':
    'ის ასევე უარესია, ვიდრე უბრალოდ ბოლო თვის გაყიდვების გამეორება, რომლის შედეგია {n}.',
  'Five neural networks were trained on this market’s own sales history, on a graphics card. This page sets them against every other method over exactly the same months. The answer is allowed to be no, and it is reported either way.':
    'ხუთი ნეირონული ქსელი გაიწვრთნა ამ ბაზრის საკუთარ გაყიდვების ისტორიაზე, ვიდეობარათზე. ეს გვერდი მათ ადარებს ყველა სხვა მეთოდს ზუსტად იმავე თვეებზე. პასუხი შეიძლება იყოს „არა“, და ის ორივე შემთხვევაში ეცნობება.',

  // ---- AI tab: pretrained models
  'best trained here':
    'საუკეთესო, აქ გაწვრთნილი',
  'best pretrained AI':
    'საუკეთესო წინასწარ გაწვრთნილი AI',
  'pretrained AI':
    'წინასწარ გაწვრთნილი AI',
  'language model':
    'ენობრივი მოდელი',
  'A model pretrained on other markets and never shown ours beats the ones trained on our own history. That points at the length of our records rather than at the method.':
    'სხვა ბაზრებზე წინასწარ გაწვრთნილი მეთოდი, რომელსაც ჩვენი არასდროს უნახავს, სჯობს იმებს, რომლებიც ჩვენს საკუთარ ისტორიაზე გაიწვრთნა. ეს ჩვენი ჩანაწერების სიმოკლეზე მიუთითებს და არა მეთოდის ნაკლზე.',
  'The models trained on our own history beat the ones pretrained elsewhere, so the panel is long enough to learn something from.':
    'ჩვენს საკუთარ ისტორიაზე გაწვრთნილი მეთოდები სჯობს სხვაგან წინასწარ გაწვრთნილებს, ანუ ჩვენი მონაცემები საკმარისად გრძელია, რომ რაღაც ისწავლონ.',

  // ---- method names for the AI tiers. Architecture names stay in Latin script:
  // they are proper names, searched for as written, and have no Georgian form.
  'Neural network (N-HiTS)': 'ნეირონული ქსელი (N-HiTS)',
  'Neural network (N-BEATS)': 'ნეირონული ქსელი (N-BEATS)',
  'Neural network (PatchTST)': 'ნეირონული ქსელი (PatchTST)',
  'Neural network (TFT)': 'ნეირონული ქსელი (TFT)',
  'Neural network (LSTM)': 'ნეირონული ქსელი (LSTM)',
  'Pretrained AI (Chronos)': 'წინასწარ გაწვრთნილი AI (Chronos)',
  'Pretrained AI (TimesFM)': 'წინასწარ გაწვრთნილი AI (TimesFM)',
  'Local language model': 'ლოკალური ენობრივი მოდელი',
  'Outside AI service (language model)': 'გარე AI სერვისი (ენობრივი მოდელი)', // [native]

  // ---- AI tab: the full-database run (pretrained models included) and its evidence
  'Five neural networks were trained on this market’s own sales history on a graphics card, and two pretrained models that have never seen it were asked too. This page sets them against every other method over exactly the same months. The answer is allowed to be no, and it is reported either way.':
    'ხუთი ნეირონული ქსელი გაიწვრთნა ამ ბაზრის საკუთარ გაყიდვების ისტორიაზე, ვიდეობარათზე, და ორ წინასწარ გაწვრთნილ მეთოდსაც, რომლებსაც ეს ისტორია არასდროს უნახავთ, ვკითხეთ. ეს გვერდი მათ ადარებს ყველა სხვა მეთოდს ზუსტად იმავე თვეებზე. პასუხი შეიძლება იყოს „არა“, და ის ორივე შემთხვევაში ეცნობება.',
  'A pretrained AI model came first': 'პირველ ადგილზე წინასწარ გაწვრთნილი AI მეთოდი გავიდა', // [native] 8.3 method
  'Measured over {k} units and {o} forecast months.': 'გაზომილია {k} მოდელზე და {o} საპროგნოზო თვეზე.', // [native] unit = car model
  '{name} is clearly better than repeating last month: {a}% to {b}% less error (95% range).':
    '{name} აშკარად სჯობს წინა თვის გამეორებას: {a}%-დან {b}%-მდე ნაკლები ცდომილება (95%-იანი დიაპაზონი).',
  '{name} could not be told apart from repeating last month.': '{name} ვერ განვასხვავეთ წინა თვის გამეორებისგან.',
  'But first place is not a clear win: {n} other methods could not be told apart from it ({list}).':
    'მაგრამ პირველი ადგილი აშკარა გამარჯვება არ არის: {n} სხვა მეთოდი მისგან ვერ განვასხვავეთ ({list}).',
  'No other method came close enough to be confused with it.': 'არცერთი სხვა მეთოდი არ მიუახლოვდა იმდენად, რომ მასთან აგვრეოდა.',
  'The best pretrained model and the best model trained on our own history could not be told apart.':
    'საუკეთესო წინასწარ გაწვრთნილი მეთოდი და ჩვენს საკუთარ ისტორიაზე გაწვრთნილი საუკეთესო მეთოდი ერთმანეთისგან ვერ განვასხვავეთ.',
  'Best first. Overall error is the main ranking, and the fair comparison with Repeat last month is that column. Against naive divides each miss by how much sales usually move from one month to the next; four months ahead every method is above 1, so compare rows with each other.':
    'საუკეთესო პირველია. მთავარი რანჟირება საერთო ცდომილებით ხდება და წინა თვის გამეორებასთან სამართლიანი შედარებაც ამ სვეტშია. „ბოლო თვის გამეორებასთან შედარებით“ თითოეულ აცდენას ყოფს იმაზე, თუ ჩვეულებრივ რამდენით იცვლება გაყიდვები ერთი თვიდან მეორემდე; ოთხი თვით წინ ყველა მეთოდი 1-ზე მეტია, ამიტომ რიგები ერთმანეთს შეადარეთ.',

  // ---- Price by VIN: the tab, the form and where each fact came from
  'Price by VIN': 'ფასი VIN-ით',
  'Paste a VIN. Three prices come back: what the car sells for here, what the same model costs new, and what the auction should take. Each comes from every model that can run, beside how well that model did when it was tested on cars that had already sold.':
    'ჩასვით VIN. დაბრუნდება სამი ფასი: რად გაიყიდება მანქანა აქ, რა ღირს იგივე მოდელი ახალი და რას აიღებს აუქციონი. თითოეული მოდის ყველა მეთოდიდან, რომელსაც აქ გაშვება შეუძლია, და მის გვერდით ჩანს, რამდენად კარგად იმუშავა ამ მეთოდმა უკვე გაყიდულ მანქანებზე შემოწმებისას.',
  'VIN': 'VIN',
  '17-character VIN': '17-სიმბოლოიანი VIN',
  'Price it': 'შეფასება', // [native] a button: a noun, register-neutral (was 'შეაფასე')
  'try one:': 'სცადეთ:',
  // 8.4: vin-central = ჩვენი მანქანების ბაზა, frozen copy = შენახული ასლი (the English
  // still names vin-central; the Georgian reader gets the plain term).
  'VIN Oracle is up: each VIN is read live from vin-central.':
    'VIN Oracle მუშაობს: ყოველი VIN პირდაპირ ჩვენი მანქანების ბაზიდან იკითხება.', // [native]
  'VIN Oracle is not answering: VINs are read from the frozen copy of vin-central.':
    'VIN Oracle არ პასუხობს: VIN-ები მანქანების ბაზის შენახული ასლიდან იკითხება.', // [native]
  'Correct what the auction feed says': 'შეასწორეთ, რასაც აუქციონის მონაცემები ამბობს',
  'Anything entered here wins over what vin-central recorded. Leave a box empty to keep the recorded value. Make, model and year also let you price a VIN vin-central does not know.':
    'აქ შეყვანილი ყველაფერი სჯობს იმას, რაც ჩვენს მანქანების ბაზაშია ჩაწერილი. დატოვეთ ველი ცარიელი, რომ ჩაწერილი მნიშვნელობა დარჩეს. მარკით, მოდელით და წლით იმ VIN-ის შეფასებაც შეიძლება, რომელიც ჩვენს მანქანების ბაზაში არ არის.', // [native]
  'damage': 'დაზიანება',
  'title': 'საკუთრების საბუთი',
  'Copart retail estimate $': 'Copart-ის საცალო შეფასება $',
  'make': 'მარკა',
  'model': 'მოდელი',
  'profit you want, % of resale': 'სასურველი მოგება, გადაყიდვის %',
  'cost of money, % a year': 'ფულის ღირებულება, % წელიწადში',
  'three prices': 'სამი ფასი',
  '{vin} is not in vin-central. Enter make, model and year under “Correct what the auction feed says” to price it anyway.':
    'VIN {vin} ჩვენს მანქანების ბაზაში არ არის. შეიყვანეთ მარკა, მოდელი და წელი განყოფილებაში „შეასწორეთ, რასაც აუქციონის მონაცემები ამბობს“, რომ მაინც შეფასდეს.',
  '{vin} is not a passenger car this system prices.': '{vin} არ არის მსუბუქი მანქანა, რომელსაც ეს სისტემა აფასებს.',
  'This car could not be priced.': 'ამ მანქანის შეფასება ვერ მოხერხდა.',
  'Where each fact came from': 'საიდან მოდის თითოეული ფაქტი',
  'Read live from vin-central through VIN Oracle.': 'წაკითხულია პირდაპირ ჩვენი მანქანების ბაზიდან, VIN Oracle-ის მეშვეობით.', // [native]
  'VIN Oracle could not be reached, so this was read from the frozen copy of vin-central, which may be out of date.':
    'VIN Oracle-თან კავშირი ვერ დამყარდა, ამიტომ ეს წაკითხულია მანქანების ბაზის შენახული ასლიდან, რომელიც შეიძლება მოძველებული იყოს.', // [native]
  'Not in vin-central: priced from what you entered.': 'ჩვენს მანქანების ბაზაში არ არის: შეფასდა თქვენ მიერ შეყვანილით.', // [native]
  'Copart retail estimate': 'Copart-ის საცალო შეფასება',
  'auction yard': 'აუქციონის მოედანი',
  'fuel': 'საწვავი',
  'drive': 'წამყვანი თვლები',
  'gearbox': 'გადაცემათა კოლოფი',
  'engine (litres)': 'ძრავი (ლიტრი)',
  'cylinders': 'ცილინდრები',
  'you entered it': 'თქვენ შეიყვანეთ',
  'You changed: {list}.': 'თქვენ შეცვალეთ: {list}.',
  'Priced as of {d}. Company sales {a}; vin-central frozen {b}.':
    'შეფასების თარიღი: {d}. კომპანიის გაყიდვები: {a}; მანქანების ბაზის შენახული ასლი: {b}.', // [native] 9.2

  // ---- Price by VIN: the three target cards
  'Three prices': 'სამი ფასი',
  'Each card shows the model that did best in testing and could price this car, its most likely number, and the ranges it gives.':
    'თითოეულ ბარათზე ჩანს მეთოდი, რომელმაც შემოწმებისას საუკეთესოდ იმუშავა და ამ მანქანის შეფასება შეძლო, მისი ყველაზე სავარაუდო ციფრი და მისი დიაპაზონები.',
  'Resale in Rustavi': 'გადაყიდვა რუსთავში',
  'New, in Georgia': 'ახალი, საქართველოში',
  'At the US auction': 'აშშ-ის აუქციონზე',
  'What it sells for once it is here, learned from the company’s own sales.':
    'რად გაიყიდება აქ ჩამოსვლის შემდეგ — ნასწავლია კომპანიის საკუთარ გაყიდვებზე.',
  'The same model at 0 km, this model year, customs cleared, from a private seller (no VAT), from myauto.ge asking prices.':
    'იგივე მოდელი 0 კმ-ზე, წლევანდელი გამოშვების, განბაჟებული, კერძო გამყიდველისგან (დღგ-ის გარეშე) — myauto.ge-ის მოთხოვნილი ფასებიდან.',
  'What it should cost to win, learned from Copart bids read after the sale.':
    'რამდენი უნდა გადაიხადოთ აუქციონზე მანქანის მოსაგებად — ნასწავლია Copart-ის შეთავაზებებზე, რომლებიც გაყიდვის შემდეგ წავიკითხეთ.', // [native] 8.3: no ფსონი
  'half of outcomes in here': 'შედეგების ნახევარი აქ ხვდება',
  '8 in 10 between': '10-დან 8 შემთხვევა',
  '9 in 10 between': '10-დან 9 შემთხვევა',
  'when it arrives ({date})': 'ჩამოსვლისას ({date})',
  'as a dealer would list it (VAT not stated; no dealer listing is new, so this carries over what dealers ask for used cars)': 'დილერის განცხადების ფასით (შედის თუ არა დღგ, არ ჩანს; დილერის არცერთი განცხადება ახალი მანქანა არ არის, ამიტომ ეს ფასი მეორადი მანქანების დილერულ ფასებს ეყრდნობა)',
  'The test winner, {name}, runs on the GPU server; this is the best model that runs here.':
    'ტესტის გამარჯვებული მეთოდი ({name}) ჩვენს სავარჯიშო კომპიუტერზე მუშაობს; ეს საუკეთესო მეთოდია, რომელიც აქ მუშაობს.', // [native] 8.3
  'This car has no Copart retail estimate, so this is the best model that never reads one.':
    'ამ მანქანას Copart-ის საცალო შეფასება არ აქვს, ამიტომ ეს საუკეთესო მეთოდია, რომელიც მას საერთოდ არ იყენებს.',
  'The best-ranked model that could price this car.': 'საუკეთესო ადგილზე მყოფი მეთოდი, რომელმაც ამ მანქანის შეფასება შეძლო.',
  'No auction model has a valid test yet: every bid the models learn from was read in one sale slot, and the only later bids were read while their sale was still running, some of them not final prices. The scores below are provisional, on those bids.':
    'აუქციონის არცერთ მეთოდს ჯერ ვალიდური შემოწმება არ აქვს: ყველა შეთავაზება, რომელზეც მეთოდები სწავლობენ, ერთი გაყიდვის სლოტიდანაა, ხოლო მოგვიანებით წაკითხული შეთავაზებები აუქციონის მიმდინარეობისას წაიკითხეს და ზოგი მათგანი საბოლოო ფასი არ არის. ქვემოთ მოცემული შედეგები წინასწარია და ამ შეთავაზებებს ეყრდნობა.', // [native] 8.3
  'Provisional test on {n} bids read while their sale was running: typical miss {m}, and its 8-in-10 range caught {c} of them.':
    'წინასწარი შემოწმება {n} შეთავაზებაზე, წაკითხული აუქციონის მიმდინარეობისას: ტიპური აცდენა {m}, ხოლო მისმა 10-დან 8-ის დიაპაზონმა მათი {c} დაიჭირა.', // [native]
  'Tested on {n} forecasts of cars that already sold: typical miss {m}, and its 8-in-10 range caught {c} of them.':
    'შემოწმდა {n} პროგნოზზე უკვე გაყიდული მანქანებისთვის: ტიპური აცდენა {m}, ხოლო მისმა 10-დან 8-ის დიაპაზონმა მათი {c} დაიჭირა.',
  // 8.3: an auction bid is შეთავაზება (ფსონი, a wager, is retired)
  'bid after the sale, which the models learned from': 'შეთავაზება გაყიდვის შემდეგ, რომელზეც მეთოდებმა ისწავლეს', // [native]
  'live bid, read before the sale': 'მიმდინარე შეთავაზება, წაკითხული გაყიდვამდე', // [native]
  'bid read after the sale': 'შეთავაზება, წაკითხული გაყიდვის შემდეგ', // [native]
  'bid read while its sale was running, not a final price': 'შეთავაზება, წაკითხული აუქციონის მიმდინარეობისას; საბოლოო ფასი არ არის', // [native]
  'last bid seen': 'ბოლო ნანახი შეთავაზება',
  'This car is one of those the auction models learned from, so this is not a test of them: they have seen its price.':
    'ეს მანქანა იმათ შორისაა, რომლებზეც აუქციონის მეთოდებმა ისწავლეს, ამიტომ ეს მათი შემოწმება არ არის: მათ მისი ფასი უკვე ნახეს.',
  'The live bid is already above this forecast’s median, and live bids end below the final price: the forecast is likely low for this car.':
    'მიმდინარე შეთავაზება უკვე აღემატება ამ პროგნოზის მედიანას, მიმდინარე შეთავაზებები კი საბოლოო ფასზე დაბლა სრულდება: ამ მანქანისთვის პროგნოზი სავარაუდოდ დაბალია.', // [native]
  // 9.2: no case suffix glued after {name} / {lo} / {hi}: label constructions instead
  'Tested on {n} block of time only, so there is no interval: it cannot be told apart from {name} or from any other model.':
    'შემოწმდა მხოლოდ {n} დროის მონაკვეთზე, ამიტომ ინტერვალი არ არსებობს: მას ვერ განვასხვავებთ ვერც მეთოდისგან „{name}“, ვერც სხვა რომელიმე მეთოდისგან.', // [native]
  'Clearly ahead of the next best, {name}: {lo} to {hi} less error per car (95% range over {n} blocks of time).':
    'აშკარად უსწრებს მომდევნო საუკეთესო მეთოდს ({name}): ერთ მანქანაზე ცდომილება ნაკლებია {lo} – {hi} ფარგლებში (95%-იანი დიაპაზონი, დროის მონაკვეთები: {n}).', // [native]
  'Not clearly ahead of {name}: the gap of {d} per car is within the noise of {n} blocks of time.':
    'აშკარად არ უსწრებს მეთოდს „{name}“: სხვაობა ერთ მანქანაზე ({d}) {n} დროის მონაკვეთის ხმაურის ფარგლებშია.', // [native]
  'Priced as {unit}: {n} company sales of it before this date.': 'შეფასდა როგორც {unit}: კომპანიის {n} გაყიდვა ამ თარიღამდე.',
  'This model is not in the generation map, so it is priced from its make and age.':
    'ეს მოდელი თაობების რუკაში არ არის, ამიტომ ფასდება მარკისა და ასაკის მიხედვით.',
  'Too few sales for the price engine itself; the engine’s number is the regression’s.':
    'თავად ფასის ფორმულისთვის გაყიდვები ძალიან ცოტაა; ფორმულის ციფრი რეგრესიიდანაა.', // [native] 8.3 price formula
  '{n} myauto.ge listings of this model, {k} of them new.': 'ამ მოდელის {n} განცხადება myauto.ge-ზე, მათგან {k} ახალი.',
  'myauto.ge has no listing of this exact model; priced from its class.':
    'myauto.ge-ზე ზუსტად ამ მოდელის განცხადება არ არის; შეფასდა მისი კლასის მიხედვით.',
  'myauto.ge has no listing of this model; priced from other models of the make.':
    'myauto.ge-ზე ამ მოდელის განცხადება არ არის; შეფასდა იმავე მარკის სხვა მოდელებით.',
  'myauto.ge has no listing of this make; priced from the whole market.':
    'myauto.ge-ზე ამ მარკის განცხადება არ არის; შეფასდა მთელი ბაზრის მიხედვით.',
  'Reads Copart’s retail estimate for this lot: {v}.': 'იყენებს Copart-ის საცალო შეფასებას ამ ლოტისთვის: {v}.',
  'No Copart retail estimate for this car.': 'ამ მანქანას Copart-ის საცალო შეფასება არ აქვს.',

  // ---- Price by VIN: model names and the side-by-side tables
  // D3/8.3: 'Price engine' = ფასის ფორმულა. ფასის ძრავი is retired: ძრავი is the car's
  // engine ('engine (litres)': 'ძრავი (ლიტრი)'), so the two collided. The old English key
  // stays for any server text that still says "Price engine".
  'Price engine': 'ფასის ფორმულა', // [native]
  // Gate A: the registry (model_cards.py) renamed 'Price engine' to 'Price formula' (D3). [native]
  'Price formula': 'ფასის ფორმულა',
  'Price formula, damped trend': 'ფასის ფორმულა, შერბილებული ტრენდით',
  'Blend of price formula, regression and trees': 'ფასის ფორმულის, რეგრესიისა და ხეების ნაზავი',
  'Price regression': 'ფასის რეგრესია',
  'Nearest comparable sales': 'უახლოესი მსგავსი გაყიდვები',
  'Median of recent sales': 'ბოლო გაყიდვების მედიანა',
  'Blend of regression and trees': 'რეგრესიისა და ხეების ნაზავი',
  'Machine learning (trees), recalibrated': 'მანქანური სწავლება (ხეები), ხელახლა კალიბრებული',
  'Nearest comparable listings': 'უახლოესი მსგავსი განცხადებები',
  'Median by make, model and year': 'მედიანა მარკის, მოდელისა და წლის მიხედვით',
  'myauto.ge’s own estimate': 'myauto.ge-ის საკუთარი შეფასება',
  'myauto.ge’s estimate, recalibrated': 'myauto.ge-ის შეფასება, ხელახლა კალიბრებული',
  'Share of Copart’s retail estimate': 'Copart-ის საცალო შეფასების წილი',
  'Price regression, with retail estimate': 'ფასის რეგრესია, საცალო შეფასებით',
  'Price regression, no retail estimate': 'ფასის რეგრესია, საცალო შეფასების გარეშე',
  'Machine learning (trees), with retail estimate': 'მანქანური სწავლება (ხეები), საცალო შეფასებით',
  'Machine learning (trees), no retail estimate': 'მანქანური სწავლება (ხეები), საცალო შეფასების გარეშე',
  'Nearest comparable lots, with retail estimate': 'უახლოესი მსგავსი ლოტები, საცალო შეფასებით',
  'Nearest comparable lots, no retail estimate': 'უახლოესი მსგავსი ლოტები, საცალო შეფასების გარეშე',
  'Neural network (MLP)': 'ნეირონული ქსელი (MLP)',
  'someone else’s estimate': 'სხვისი შეფასება',
  // 8.3: a forecaster is a მეთოდი; GPU server = ჩვენი სავარჯიშო კომპიუტერი
  'Every model, side by side': 'ყველა მეთოდი, გვერდიგვერდ', // [native]
  'Ordered by how they did in testing, best first. The highlighted row is the one the card above uses. The AI models run on the GPU server and show their test score only.':
    'დალაგებულია შემოწმების შედეგით, საუკეთესო პირველია. მონიშნული რიგი ისაა, რომელსაც ზემოთ ბარათი იყენებს. AI მეთოდები ჩვენს სავარჯიშო კომპიუტერზე მუშაობს და მხოლოდ ტესტის შედეგს აჩვენებს.', // [native]
  'Resale: every model': 'გადაყიდვა: ყველა მეთოდი', // [native]
  'New price: every model': 'ახლის ფასი: ყველა მეთოდი', // [native]
  'Auction: every model': 'აუქციონი: ყველა მეთოდი', // [native]
  'new, this car': 'ახალი, ეს მანქანა',
  'this car': 'ეს მანქანა',
  'when it arrives': 'ჩამოსვლისას',
  'Average error over every tested car, in dollars. Lower is better.':
    'საშუალო ცდომილება ყველა შემოწმებულ მანქანაზე, დოლარებში. ნაკლები სჯობს.',
  'tested error': 'ტესტის ცდომილება',
  '8 in 10 caught': '10-დან 8-ის დაჭერა',
  'against the winner': 'გამარჯვებულთან შედარებით',
  'Tested error on the held-out listings at 100 km or less.': 'ტესტის ცდომილება გადადებულ განცხადებებზე, 100 კმ-მდე გარბენით.',
  'error on new cars': 'ცდომილება ახალ მანქანებზე',
  'runs on the GPU server: test score only': 'მუშაობს ჩვენს სავარჯიშო კომპიუტერზე: მხოლოდ ტესტის შედეგი', // [native]
  'needs a myauto.ge listing’s own estimate, which a VIN does not have':
    'სჭირდება myauto.ge-ის განცხადების საკუთარი შეფასება, რომელიც VIN-ს არ აქვს',
  'could not price this car here': 'აქ ამ მანქანის შეფასება ვერ მოხერხდა',
  'assumes a typical retail estimate': 'ვარაუდობს ტიპურ საცალო შეფასებას',
  'winner': 'გამარჯვებული',
  '95% range: {lo} to {hi} per car': '95%-იანი დიაპაზონი ერთ მანქანაზე: {lo} – {hi}', // [native] 9.2
  'no interval': 'ინტერვალი არ არის',
  'clearly behind': 'აშკარად ჩამორჩება',
  'within noise': 'ხმაურის ფარგლებში',

  // ---- Price by VIN: the six-month resale path
  'Resale over the next six months': 'გადაყიდვა მომდევნო ექვს თვეში',
  'The same car priced month by month from today. The dashed line marks the day it arrives in Rustavi, which is the price the bid below uses.':
    'იგივე მანქანა, შეფასებული თვიდან თვემდე დღეიდან. წყვეტილი ხაზი აღნიშნავს დღეს, როცა ის რუსთავში ჩამოდის — სწორედ ამ ფასს იყენებს ქვემოთ მაქსიმალური ფასი.', // [native] 8.3: no ფსონი
  'Resale price over the next six months': 'გადაყიდვის ფასი მომდევნო ექვს თვეში',
  'arrives': 'ჩამოდის',
  'most likely': 'ყველაზე სავარაუდო',
  'half of outcomes': 'შედეგების ნახევარი',
  'price engine alone': 'მხოლოდ ფასის ფორმულა', // [native] 8.3
  'the most likely price in each month': 'ყველაზე სავარაუდო ფასი ყოველ თვეში',
  'half of outcomes land in here': 'შედეგების ნახევარი აქ ხვდება',
  '8 in 10 outcomes land in here': '10-დან 8 შედეგი აქ ხვდება',
  'Arrives in Rustavi': 'ჩამოდის რუსთავში',
  'the date the deal below prices the car at': 'თარიღი, რომლითაც ქვემოთ გარიგება აფასებს მანქანას',

  // ---- Price by VIN: max bid and the deal
  'What to bid, and whether it pays': 'რამდენი შევთავაზოთ და ღირს თუ არა', // [native] 8.3
  'what it sells for when it arrives': 'რად გაიყიდება ჩამოსვლისას',
  'Before repairs the most you could bid is {v}. Take your repair estimate off that, or enter it above.':
    'შეკეთებამდე მაქსიმალური შეთავაზება: {v}. გამოაკელით შეკეთების შეფასება, ან შეიყვანეთ ზემოთ.', // [native] as ka/car.ts
  'Even before repairs the costs exceed the resale price.': 'შეკეთებამდეც კი ხარჯები აღემატება გადაყიდვის ფასს.',
  'not supplied': 'არ არის მითითებული',
  'The resale price is taken at arrival, {days} days after the auction: the median for the {n} cars the company sold in the 12 months to {end}. Model: {name}.':
    'გადაყიდვის ფასი აღებულია ჩამოსვლის დღისთვის, აუქციონიდან {days} დღეში: ეს მედიანაა იმ {n} მანქანისა, რომლებიც კომპანიამ გაყიდა 12 თვეში, ბოლო თარიღი: {end}. მეთოდი: {name}.', // [native] 9.2
  'Is it worth it?': 'ღირს კი?',
  'Not enough to judge the deal: one of the resale and auction forecasts is missing.':
    'გარიგების შესაფასებლად საკმარისი არ არის: გადაყიდვის ან აუქციონის პროგნოზი აკლია.',
  'expected profit': 'მოსალოდნელი მოგება',
  'sells for when it arrives': 'იყიდება ჩამოსვლისას',
  'expected auction price': 'მოსალოდნელი აუქციონის ფასი',
  'chance of any profit': 'რაიმე მოგების შანსი',
  'profit, 8 in 10 between': 'მოგება, 10-დან 8 შემთხვევა',
  'The resale and auction prices are drawn as if independent. In fact a better car costs more and sells for more, so the real spread of profit is narrower and the true chance is further from even than shown.':
    'გადაყიდვისა და აუქციონის ფასები ისეა აღებული, თითქოს ერთმანეთზე არ იყოს დამოკიდებული. სინამდვილეში უკეთესი მანქანა მეტი ღირს და უფრო ძვირადაც იყიდება, ამიტომ მოგების რეალური გაფანტვა უფრო ვიწროა და ნამდვილი შანსი 50%-ს უფრო შორდება, ვიდრე აქ ჩანს.',
  'The auction is expected to clear at {a}, above the {m} maximum bid.':
    'აუქციონის მოსალოდნელი საბოლოო ფასი: {a}. ეს მაქსიმალურ ფასზე ({m}) მაღალია.', // [native] // 8.3 + 9.2
  'The auction is expected to clear at {a}, below the {m} maximum bid.':
    'აუქციონის მოსალოდნელი საბოლოო ფასი: {a}. ეს მაქსიმალურ ფასზე ({m}) დაბალია.', // [native]

  // ---- Price by VIN: what this rests on
  'What this rests on': 'რას ეყრდნობა ეს',
  'No auction model has a valid test yet. The models learn from {rows} cars whose bid was read after their sale, all from one sale slot, so nothing later is left to test them on. The ranking shown is provisional: it scores {scored} bids read 45 minutes into a sale that was still running, some of them not final prices.':
    'აუქციონის არცერთ მეთოდს ჯერ ვალიდური შემოწმება არ აქვს. მეთოდები სწავლობენ {rows} მანქანაზე, რომელთა შეთავაზებაც გაყიდვის შემდეგ წაიკითხეს, ყველა ერთი გაყიდვის სლოტიდან, ამიტომ შესამოწმებლად უფრო გვიანდელი არაფერი რჩება. ნაჩვენები რეიტინგი წინასწარია: ის აფასებს {scored} შეთავაზებას, წაკითხულს აუქციონის დაწყებიდან 45 წუთში, როცა ის ჯერ კიდევ მიმდინარეობდა, და ზოგი მათგანი საბოლოო ფასი არ არის.', // [native] 8.3
  'The auction price is a proxy: the last bid Copart showed once the sale time had passed, not a confirmed hammer price. It is learned from {rows} cars and tested on {scored} from a single block of time, so no auction model is proven better than another.':
    'აუქციონის ფასი მიახლოებაა: ბოლო შეთავაზება, რომელსაც Copart გაყიდვის დროის გასვლის შემდეგ აჩვენებდა, და არა დადასტურებული საბოლოო ფასი. ნასწავლია {rows} მანქანაზე და შემოწმებულია ერთი დროის მონაკვეთის მანქანებზე (რაოდენობა: {scored}), ამიტომ არცერთი აუქციონის მეთოდი არ არის დამტკიცებულად სხვაზე უკეთესი.', // [native] 8.3 + 9.2
  'The new price is thin: three weeks of myauto.ge asking prices, and only {n} of the tested listings were at 0 km. It is a model of the whole market asked about 0 km.':
    'ახლის ფასი სუსტ მონაცემებს ეყრდნობა: myauto.ge-ის მოთხოვნილი ფასები სამი კვირის განმავლობაში, და შემოწმებული განცხადებებიდან მხოლოდ {n} იყო 0 კმ-ზე. ეს მთელი ბაზრის მეთოდია, რომელსაც 0 კმ-ზე ვეკითხებით.',
  'The new price is given twice: from a private seller, who charges no VAT, and as a dealer would list it. The listings do not state whether a dealer’s price includes 18% VAT, so the dealer figure’s VAT basis is unknown. No dealer listing is a new car, so the dealer figure carries over what dealers ask for used cars.':
    'ახლის ფასი ორჯერაა მოცემული: კერძო გამყიდველისგან, რომელიც დღგ-ს არ იხდის, და დილერის განცხადების ფასით. განცხადებებში არ ჩანს, შედის თუ არა დილერის ფასში 18%-იანი დღგ, ამიტომ დილერის ფასის დღგ-ის საფუძველი უცნობია. დილერის არცერთი განცხადება ახალი მანქანა არ არის, ამიტომ დილერის ფასი მეორადი მანქანების დილერულ ფასებს ეყრდნობა.',
  'The AI models (neural networks and pretrained models) run on the GPU server. This page shows how they scored in testing, never a live number for this car.':
    'AI მეთოდები (ნეირონული ქსელები და წინასწარ გაწვრთნილი მეთოდები) ჩვენს სავარჯიშო კომპიუტერზე მუშაობს. ეს გვერდი აჩვენებს, როგორ იმუშავეს მათ შემოწმებისას, და არასდროს — ცოცხალ ციფრს ამ მანქანისთვის.', // [native] 8.3
  'VIN Oracle could not be reached, so the car was read from the frozen copy of vin-central, which may be out of date.':
    'VIN Oracle-თან კავშირი ვერ დამყარდა, ამიტომ მანქანა წაკითხულია მანქანების ბაზის შენახული ასლიდან, რომელიც შეიძლება მოძველებული იყოს.', // [native] 8.4
  'Repair cost is never guessed. Without one, the bid is withheld and the deal shows the most a repair can cost.':
    'შეკეთების ღირებულება არასდროს გამოიცნობა. მის გარეშე მაქსიმალური ფასი არ გამოითვლება, ხოლო გარიგება აჩვენებს, მაქსიმუმ რამდენი შეიძლება დაჯდეს შეკეთება.', // [native] 8.3

  // ---- Price by VIN: unknowns, warming, bid floor, rough figures
  'These models are being fitted in the background after a restart or a code change. Ask again in a few minutes.':
    'ეს მეთოდები ფონურ რეჟიმში ისწავლება გადატვირთვის ან კოდის ცვლილების შემდეგ. სცადეთ ხელახლა რამდენიმე წუთში.',
  'Some of the price models are still being fitted after a restart or a code change. Their cards say so; press “Price it” again in a few minutes.':
    'ფასის ზოგი მეთოდი ჯერ კიდევ ისწავლება გადატვირთვის ან კოდის ცვლილების შემდეგ. მათი ბარათები ამას აღნიშნავს; რამდენიმე წუთში ხელახლა დააჭირეთ ღილაკს „შეფასება“.',
  'The company has never sold this model, so this price is borrowed from other models: treat it as a rough figure.':
    'კომპანიას ეს მოდელი არასდროს გაუყიდია, ამიტომ ფასი სხვა მოდელებიდანაა ნასესხები: მიიღეთ როგორც მიახლოებითი ციფრი.',
  'So this is an extrapolation, not a market price: no new listing of this model, or none of a recent model year.':
    'ამიტომ ეს ექსტრაპოლაციაა და არა საბაზრო ფასი: ამ მოდელის ახალი განცხადება არ არის, ან არცერთი არ არის ბოლო წლების გამოშვების.',
  'The newest model year listed is {y}.': 'ყველაზე ახალი გამოშვების წელი განცხადებებში: {y}.',
  'A bid of {v} was read after this lot’s sale, above this forecast’s median: the forecast is below a price already seen. The deal below takes the auction price as at least {v}.':
    'ამ ლოტის გაყიდვის შემდეგ წაკითხული შეთავაზება ({v}) ამ პროგნოზის მედიანაზე მაღალია: პროგნოზი უკვე ნანახ ფასზე დაბალია. ქვემოთ გარიგება აუქციონის ფასად იღებს არანაკლებ ამ თანხისა: {v}.', // [native] 8.3 + 9.2
  'A bid of {v} has already been seen on this lot, above this forecast’s median. The deal below takes the auction price as at least {v}.':
    'ამ ლოტზე უკვე ნანახია შეთავაზება ({v}), ამ პროგნოზის მედიანაზე მაღალი. ქვემოთ გარიგება აუქციონის ფასად იღებს არანაკლებ ამ თანხისა: {v}.', // [native] 8.3 + 9.2
  'The model of this car is not known, so it is not priced: a price is always the price of a model. Enter the model under “Correct what the auction feed says” to price it.':
    'ამ მანქანის მოდელი უცნობია, ამიტომ ის არ ფასდება: ფასი ყოველთვის მოდელის ფასია. შესაფასებლად შეიყვანეთ მოდელი ველში „შეასწორეთ, რასაც აუქციონის მონაცემები ამბობს“.',
  'The odometer reads {km} km on a {year} car, which is a blank, not a reading; the car is priced with its mileage unknown.':
    'ოდომეტრი {year} წლის მანქანაზე {km} კმ-ს აჩვენებს — ეს ცარიელი ველია და არა ჩვენება; მანქანა უცნობი გარბენით ფასდება.',
  'No source gives this car’s fuel; it is taken as {fuel}.': 'არცერთი წყარო ამ მანქანის საწვავს არ ასახელებს; აღებულია როგორც {fuel}.',
  'The new price is an extrapolation, not a market price: myauto.ge has no new listing of this model, or none of a recent model year.':
    'ახლის ფასი ექსტრაპოლაციაა და არა საბაზრო ფასი: myauto.ge-ზე ამ მოდელის ახალი განცხადება არ არის, ან არცერთი არ არის ბოლო წლების გამოშვების.',
  'The server runs price code older than the files on disk; it needs a restart to load the current code.':
    'სერვერზე ფასის კოდის ძველი ვერსია მუშაობს; მიმდინარე კოდის ჩასატვირთად საჭიროა გადატვირთვა.',
  'What is left after the auction price, getting it here and repairs, drawn from the ranges of the resale and auction forecasts.':
    'რა რჩება აუქციონის ფასის, ჩამოტანისა და შეკეთების შემდეგ — გადაყიდვისა და აუქციონის პროგნოზების დიაპაზონებიდან გამოთვლილი.',
  'typical profit': 'ტიპური მოგება',
  'average profit': 'საშუალო მოგება',
  'its price after the sale, used as the auction price': 'მისი ფასი გაყიდვის შემდეგ, აღებულია აუქციონის ფასად',
  'bid already seen, the least the auction will take': 'უკვე ნანახი შეთავაზება — მინიმუმი, რასაც აუქციონი აიღებს', // [native] 8.3
  'not reliable here': 'აქ სანდო არ არის',
  'a model the price engine does not know': 'მოდელს, რომელიც ფასის ფორმულამ არ იცის', // [native] 8.3
  'a model the company has never sold': 'მოდელს, რომელიც კომპანიას არასდროს გაუყიდია',
  'an unknown mileage': 'უცნობ გარბენს',
  'a landed cost assumed at 22% of resale, with no record for this model': 'ჩამოტანის ხარჯს, აღებულს გადაყიდვის 22%-ად, რადგან ამ მოდელზე ჩანაწერი არ არის',
  'Before repairs this car typically makes {m} ({p} chance of any profit): repairs must cost less than that for it to pay more often than not.':
    'შეკეთებამდე ამ მანქანის ტიპური მოგებაა {m} (რაიმე მოგების შანსი {p}): შეკეთება ამაზე ნაკლები უნდა დაჯდეს, რომ უფრო ხშირად მოგებაში გავიდეს, ვიდრე წაგებაში.', // [native] 9.2
  'Likely profitable: typical profit {m}, a {p} chance of making money if it is bought at the expected auction price.':
    'სავარაუდოდ მომგებიანია: ტიპური მოგება {m}, მოგების შანსი {p}, თუ მოსალოდნელ აუქციონის ფასად იყიდება.',
  'Marginal: typical profit {m} and a {p} chance of making money; the ranges overlap too much to call.':
    'ზღვარზეა: ტიპური მოგება {m} და მოგების შანსი {p}; დიაპაზონები ზედმეტად ფარავს ერთმანეთს დასკვნისთვის.',
  'Even before repairs this car typically loses {m} ({p} chance of any profit).':
    'შეკეთებამდეც კი ამ მანქანის ტიპური ზარალია {m} (რაიმე მოგების შანსი {p}).', // [native] 9.2
  'Likely to lose money: typical result {m}, only a {p} chance of profit.':
    'სავარაუდოდ წამგებიანია: ტიპური შედეგი {m}, მოგების შანსი მხოლოდ {p}.',
  'This car’s auction price is already known: {v}, the last bid after its sale, and the deal uses it.':
    'ამ მანქანის აუქციონის ფასი უკვე ცნობილია: {v}, ბოლო შეთავაზება გაყიდვის შემდეგ, და გარიგება მას იყენებს.', // [native] 8.3
  'A live bid of {v} was read before the sale, so the deal takes the auction price as at least that.':
    'გაყიდვამდე წაკითხული იყო მიმდინარე შეთავაზება ({v}), ამიტომ გარიგება აუქციონის ფასად სულ მცირე ამას იღებს.', // [native]
  'A bid of {v} was read after the sale, so the deal takes the auction price as at least that.':
    'გაყიდვის შემდეგ წაკითხული იყო შეთავაზება ({v}), ამიტომ გარიგება აუქციონის ფასად სულ მცირე ამას იღებს.', // [native]
  'A bid of {v} has already been seen on this lot, so the deal takes the auction price as at least that.':
    'ამ ლოტზე უკვე ნანახია შეთავაზება ({v}), ამიტომ გარიგება აუქციონის ფასად სულ მცირე ამას იღებს.', // [native]
  'electric': 'ელექტრო',
  'hybrid': 'ჰიბრიდი',
  'plugin_hybrid': 'დატენვადი ჰიბრიდი',
  'petrol': 'ბენზინი',
  'diesel': 'დიზელი',
  // ---- Price by VIN: the price engine's formula (2026-10-19: resale at sale, risk buffer,
  //      repair contingency, holding cost beside the bid, the engine's statuses)
  // 8.3 in this block: max bid = მაქსიმალური ფასი (no ფსონი), price engine = ფასის ფორმულა,
  // risk buffer = უსაფრთხოების მარაგი, the forecaster = მეთოდი; 9.2: no suffix after {x}.
  'resale at expected sale, {date}': 'გადაყიდვის ფასი მოსალოდნელი გაყიდვისას, {date}', // [native]
  'repair contingency (the price engine’s {v})': 'შეკეთების რეზერვი (ფასის ფორმულით: {v})', // [native]
  'holding cost (in the bid)': 'შენახვის ხარჯი (მაქსიმალურ ფასში შედის)', // [native]
  'the profit you want ({p} of resale, an assumption)': 'სასურველი მოგება (გადაყიდვის {p}, დაშვება)',
  'risk buffer: held back in case it sells low': 'უსაფრთხოების მარაგი: გადანახული, თუ იაფად გაიყიდა', // [native]
  'The {v} repair contingency is already off.': 'შეკეთების რეზერვი ({v}) უკვე გამოკლებულია.',
  'holding cost over auction to sale at {r} a year (not in max bid)':
    'შენახვის ხარჯი აუქციონიდან გაყიდვამდე, წელიწადში {r} (მაქსიმალურ ფასში არ შედის)', // [native]
  'The resale price is taken at the expected sale date, {date}: {days} days after the auction, the median auction-to-sale time of the {n} cars the company sold in the 12 months to {end}. The price engine prices at 6 months. Model: {name}.':
    'გადაყიდვის ფასი აღებულია მოსალოდნელი გაყიდვის დღისთვის, {date}: აუქციონიდან {days} დღეში — ეს აუქციონიდან გაყიდვამდე დროის მედიანაა იმ {n} მანქანისა, რომლებიც კომპანიამ გაყიდა 12 თვეში, ბოლო თარიღი: {end}. ფასის ფორმულა 6 თვეზე აფასებს. მეთოდი: {name}.', // [native]
  'The resale price is taken at the expected sale date, {date}: {days} days after {auction}, taken as the auction day because this car has no auction still ahead of its sale; {days} days is the median auction-to-sale time of the {n} cars the company sold in the 12 months to {end}. The price engine prices at 6 months. Model: {name}.':
    'გადაყიდვის ფასი აღებულია მოსალოდნელი გაყიდვის დღისთვის, {date}: {days} დღე იმ დღიდან, რომელიც აუქციონის დღედ არის მიღებული ({auction}), რადგან ამ მანქანას გაყიდვამდე წინ აუქციონი არ აქვს; {days} დღე აუქციონიდან გაყიდვამდე დროის მედიანაა იმ {n} მანქანისა, რომლებიც კომპანიამ გაყიდა 12 თვეში, ბოლო თარიღი: {end}. ფასის ფორმულა 6 თვეზე აფასებს. მეთოდი: {name}.', // [native]
  'The resale price is taken at the expected sale date, {date}: {days} days after the car’s auction on {auction}, the median auction-to-sale time of the {n} cars the company sold in the 12 months to {end}. The price engine prices at 6 months. Model: {name}.':
    'გადაყიდვის ფასი აღებულია მოსალოდნელი გაყიდვის დღისთვის, {date}: მანქანის აუქციონიდან ({auction}) {days} დღეში — ეს აუქციონიდან გაყიდვამდე დროის მედიანაა იმ {n} მანქანისა, რომლებიც კომპანიამ გაყიდა 12 თვეში, ბოლო თარიღი: {end}. ფასის ფორმულა 6 თვეზე აფასებს. მეთოდი: {name}.', // [native]
  'At arrival ({date}, {days} days after the auction) it would be {v}; shown for information only.':
    'ჩამოსვლისას ({date}, აუქციონიდან {days} დღეში) ის {v} იქნებოდა; ნაჩვენებია მხოლოდ ინფორმაციისთვის.',
  'Margin {m} of resale is an assumption: the price engine’s spec gives no value, and the company’s realised gross margin is a median 30.3% before repair. The risk buffer is {k} of the gap to the lower quartile and repair carries a {c} contingency, both the price engine’s defaults.':
    'მარჟა (გადაყიდვის {m}) დაშვებაა: ფასის ფორმულის სპეციფიკაცია მნიშვნელობას არ იძლევა, ხოლო კომპანიის რეალური მთლიანი მარჟის მედიანა შეკეთებამდე 30.3%-ია. უსაფრთხოების მარაგი: ქვედა კვარტილამდე სხვაობის {k}; შეკეთების რეზერვი: {c} — ორივე ფასის ფორმულის ნაგულისხმევი მნიშვნელობაა.', // [native] 8.3 + 9.2
  'Landed cost: the median of {n} records of every destination (too few bound for Georgia).':
    'ჩამოტანის ხარჯი: ყველა მიმართულების {n} ჩანაწერის მედიანა (საქართველოს მიმართულებით ძალიან ცოტაა).',
  'Landed cost: the median of {n} records bound for Georgia.':
    'ჩამოტანის ხარჯი: საქართველოს მიმართულების {n} ჩანაწერის მედიანა.',
  'typical profit before the repair estimate': 'ტიპური მოგება შეკეთების შეფასებამდე',
  'sells for at the expected sale ({date})': 'იყიდება მოსალოდნელი გაყიდვისას ({date})',
  'repair contingency': 'შეკეთების რეზერვი',
  'holding cost (not in the price engine’s formula)': 'შენახვის ხარჯი (ფასის ფორმულაში არ შედის)', // [native]
  'typical profit after holding cost': 'ტიპური მოგება შენახვის ხარჯის შემდეგ',
  'resale at expected sale, {date} (the bid uses this)': 'გადაყიდვის ფასი მოსალოდნელი გაყიდვისას, {date} (მაქსიმალური ფასი ამას იყენებს)', // [native]
  'when it arrives ({date}), for information': 'ჩამოსვლისას ({date}), ინფორმაციისთვის',
  'price-engine formula, at 6 months ({date})': 'ფასის ფორმულა, 6 თვეში ({date})', // [native]
  'no number ({code})': 'ციფრი არ არის ({code})',
  'at expected sale': 'მოსალოდნელი გაყიდვისას',
  'expected sale': 'მოსალოდნელი გაყიდვა',
  'Expected sale': 'მოსალოდნელი გაყიდვა',
  'information only': 'მხოლოდ ინფორმაციისთვის',
  'the date the bid and the deal below price the car at': 'თარიღი, რომლითაც ქვემოთ მაქსიმალური ფასი და გარიგება აფასებს მანქანას', // [native]
  'The same car priced month by month from today. The grey dashed line marks the day it arrives in Rustavi; the coloured one marks the expected sale, which is the price the bid below uses.':
    'იგივე მანქანა, შეფასებული თვიდან თვემდე დღეიდან. ნაცრისფერი წყვეტილი ხაზი აღნიშნავს დღეს, როცა ის რუსთავში ჩამოდის; ფერადი — მოსალოდნელ გაყიდვას, რომლის ფასსაც ქვემოთ მაქსიმალური ფასი იყენებს.', // [native]
  'cost of money, % a year (holding cost, not in the bid)': 'ფულის ღირებულება, % წელიწადში (შენახვის ხარჯი, მაქსიმალურ ფასში არ შედის)', // [native]
  'risk buffer, % of the gap to the lower quartile': 'უსაფრთხოების მარაგი, ქვედა კვარტილამდე სხვაობის %', // [native]
  'repair contingency $': 'შეკეთების რეზერვი $',
  'Outside the price engine’s coverage': 'ფასის ფორმულის დაფარვის მიღმა', // [native]
  'The prices below come from our own models, which price it anyway; the price engine would give no number.':
    'ქვემოთ მოცემული ფასები ჩვენი მეთოდებიდანაა, რომლებიც მას მაინც აფასებენ; ფასის ფორმულა ციფრს არ მისცემდა.', // [native]
  'Price engine status {code}: {text}': 'ფასის ფორმულის სტატუსი {code}: {text}', // [native]
  'Outside the price engine’s coverage ({code}): the price engine would give no number for this car; ours prices it anyway.':
    'ფასის ფორმულის დაფარვის მიღმა ({code}): ფასის ფორმულა ამ მანქანისთვის ციფრს არ მისცემდა; ჩვენი მეთოდი მას მაინც აფასებს.', // [native]
  'The max bid and the deal price the resale at the expected sale date, {date}: the auction date plus the median {days} days from auction to sale of the company’s cars sold in the last 12 months (the price engine prices at 6 months). The price at arrival is shown for information only.':
    'მაქსიმალური ფასი და გარიგება გადაყიდვას მოსალოდნელი გაყიდვის დღისთვის აფასებს, {date}: აუქციონის თარიღს ემატება აუქციონიდან გაყიდვამდე დროის მედიანა, {days} დღე, ბოლო 12 თვეში გაყიდული კომპანიის მანქანებისა (ფასის ფორმულა 6 თვეზე აფასებს). ჩამოსვლისას ფასი ნაჩვენებია მხოლოდ ინფორმაციისთვის.', // [native]
  'The max bid and the deal price the resale at the expected sale date, {date}: {auction}, taken as the auction date because this car has no auction still ahead of its sale, plus the median {days} days from auction to sale of the company’s cars sold in the last 12 months (the price engine prices at 6 months). The price at arrival is shown for information only.':
    'მაქსიმალური ფასი და გარიგება გადაყიდვას მოსალოდნელი გაყიდვის დღისთვის აფასებს, {date}: {auction} აუქციონის თარიღად არის მიღებული, რადგან ამ მანქანას გაყიდვამდე წინ აუქციონი არ აქვს, და მას ემატება აუქციონიდან გაყიდვამდე დროის მედიანა, {days} დღე, ბოლო 12 თვეში გაყიდული კომპანიის მანქანებისა (ფასის ფორმულა 6 თვეზე აფასებს). ჩამოსვლისას ფასი ნაჩვენებია მხოლოდ ინფორმაციისთვის.', // [native]
  // the price engine's statuses (demandlab.flags.MESSAGES), as the API sends them in English
  'Year or mileage is outside the range the model is fitted on.':
    'წელი ან გარბენი იმ დიაპაზონის გარეთაა, რომელზეც მეთოდია მორგებული.',
  'Too few sales for this unit to forecast from.': 'ამ მოდელის გაყიდვები ძალიან ცოტაა პროგნოზისთვის.',
  'This model is in the generation map but the model year falls outside every generation — the map needs a row.':
    'ეს მოდელი თაობების რუკაშია, მაგრამ მოდელის წელი არცერთ თაობაში არ ხვდება — რუკას ახალი სტრიქონი სჭირდება.',
  'A young generation whose depreciation pace is still being discovered. Our largest backtest miss was a unit like this.':
    'ახალი თაობა, რომლის გაიაფების ტემპი ჯერ კიდევ ირკვევა. ტესტში ჩვენი ყველაზე დიდი აცდენა სწორედ ასეთ მოდელზე იყო.',
  'Far from typical stock — the mileage or year adjustment is less reliable here.':
    'ტიპური მარაგისგან შორსაა — გარბენის ან წლის კორექცია აქ ნაკლებად სანდოა.',
  'Purchases of this unit have run well above their norm; a glut of listings usually follows about five months later.':
    'ამ მოდელის შესყიდვები ნორმას საგრძნობლად აჭარბებს; განცხადებების სიჭარბე ჩვეულებრივ დაახლოებით ხუთი თვის შემდეგ მოდის.',
  'Too few past purchases to say whether buying is unusual.':
    'წარსული შესყიდვები ძალიან ცოტაა იმის სათქმელად, უჩვეულოა თუ არა ყიდვა.',
  'An external event in force applies to this car.': 'ამ მანქანაზე მოქმედი გარე მოვლენა ვრცელდება.',
  'An announced external event will apply to this car.': 'ამ მანქანაზე გამოცხადებული გარე მოვლენა გავრცელდება.',
  'The change detector is flagging this unit or segment.': 'ცვლილების დეტექტორი ამ მოდელს ან ძარის ტიპს აღნიშნავს.', // 8.4 segment = ძარის ტიპი
  // the bid-policy caveat (D4, D6, D7), composed client-side so it translates with its numbers
  'Margin {m} of resale is an assumption: the price engine’s spec gives no value (realised gross margin is a median 30.3% before repair). Repair carries a {c} contingency and the risk buffer is {k} of the gap to the lower quartile, both the price engine’s defaults. The holding cost ({r} a year, an assumption with no cited source) is subtracted from the bid.':
    'მარჟა (გადაყიდვის {m}) დაშვებაა: ფასის ფორმულის სპეციფიკაცია მნიშვნელობას არ იძლევა (კომპანიის რეალური მთლიანი მარჟის მედიანა შეკეთებამდე 30.3%-ია). შეკეთების რეზერვი: {c}; უსაფრთხოების მარაგი: ქვედა კვარტილამდე სხვაობის {k} — ორივე ფასის ფორმულის ნაგულისხმევი მნიშვნელობაა. შენახვის ხარჯი ({r} წელიწადში, დაშვება, წყაროს გარეშე) მაქსიმალურ ფასს აკლდება.', // [native] 8.3 + 9.2
  'Margin {m} of resale is an assumption: the price engine’s spec gives no value (realised gross margin is a median 30.3% before repair). Repair carries a {c} contingency and the risk buffer is {k} of the gap to the lower quartile, both the price engine’s defaults. The holding cost ({r} a year, an assumption with no cited source) is shown but not subtracted from the bid, as in the price engine’s formula.':
    'მარჟა (გადაყიდვის {m}) დაშვებაა: ფასის ფორმულის სპეციფიკაცია მნიშვნელობას არ იძლევა (კომპანიის რეალური მთლიანი მარჟის მედიანა შეკეთებამდე 30.3%-ია). შეკეთების რეზერვი: {c}; უსაფრთხოების მარაგი: ქვედა კვარტილამდე სხვაობის {k} — ორივე ფასის ფორმულის ნაგულისხმევი მნიშვნელობაა. შენახვის ხარჯი ({r} წელიწადში, დაშვება, წყაროს გარეშე) ნაჩვენებია, მაგრამ მაქსიმალურ ფასს არ აკლდება, როგორც ფასის ფორმულაში.', // [native] 8.3 + 9.2

  // ---- WP0 hotfixes (ux-redesign §11.3), 2026-10-20. Every value in this block is a
  //      draft for the native review (docs/ka-terms-review.md, WP11): native-check.
  //      Written to the §8.3 terms: no ფსონი (max bid = მაქსიმალური ფასი), body type =
  //      ძარის ტიპი, and no case suffix glued after a {placeholder} (§9.2).
  // the holding cost when no holding time is known (never "$0")
  'not estimated - the bid is optimistic': 'არ არის შეფასებული - მაქსიმალური ფასი ზედმეტად ოპტიმისტურია',
  'not estimated - the profit is optimistic': 'არ არის შეფასებული - მოგება ზედმეტად ოპტიმისტურია',
  'not estimated: no holding time is known': 'არ არის შეფასებული: შენახვის ვადა უცნობია',
  'holding cost (not in max bid)': 'შენახვის ხარჯი (მაქსიმალურ ფასში არ შედის)',
  // the deal verdict when the deal is rough: no probability, the reasons instead
  'Before repairs this car typically makes {m}: repairs must cost less than that for it to pay.':
    'შეკეთებამდე ტიპური მოგება: {m}. შეკეთება ამაზე ნაკლები უნდა დაჯდეს, რომ მანქანამ მოგება მოიტანოს.',
  'Likely profitable: typical profit {m}.': 'სავარაუდოდ მომგებიანია: ტიპური მოგება {m}.',
  'Marginal: typical profit {m}; the ranges overlap too much to call.':
    'ზღვარზეა: ტიპური მოგება {m}; დიაპაზონები ზედმეტად ფარავს ერთმანეთს დასკვნისთვის.',
  'Even before repairs this car typically loses {m}.': 'შეკეთებამდეც კი ტიპური ზარალი: {m}.',
  'Likely to lose money: typical result {m}.': 'სავარაუდოდ წამგებიანია: ტიპური შედეგი {m}.',
  'The chance of profit is not reliable here: this is a rough figure that rests on {why}.':
    'მოგების შანსი აქ სანდო არ არის: ეს მიახლოებითი ციფრია. ის ეყრდნობა: {why}.',
  // What to bid (DecideCard)
  'required': 'სავალდებულო',
  'no reason was given': 'მიზეზი არ არის მითითებული',
  // One car, everything (UnitView): the failure and empty states
  'Could not reach the forecasts': 'პროგნოზებთან დაკავშირება ვერ მოხერხდა',
  'The list of cars did not load, so nothing on this screen can be worked out. Check that the Demand Lab server is running, then reload the page.':
    'მანქანების სია ვერ ჩაიტვირთა, ამიტომ ამ ეკრანზე ვერაფერი გამოითვლება. შეამოწმეთ, მუშაობს თუ არა სერვერი (Demand Lab), და თავიდან ჩატვირთეთ გვერდი.',
  'the list of cars': 'მანქანების სია',
  'no time-to-sell estimate for this car': 'ამ მანქანაზე გაყიდვის ვადის შეფასება არ არის',
  'no trend to show for this body type': 'ამ ძარის ტიპზე ტენდენცია არ არის',
  // What one car is worth (PriceCard)
  'no forecast': 'პროგნოზი არ არის',
  'central estimate': 'ყველაზე სავარაუდო',
  'about {n} months': 'დაახლოებით {n} თვე',
  'not enough sales yet — {n} of the 30 we need': 'ჯერ საკმარისი გაყიდვა არ არის — {n}, საჭიროა 30',
  'no baseline': 'შესადარებელი ნორმა არ არის',
  // the plain-words box
  'writing…': 'იწერება…',
  'Plain-words explanation needs a language model, which is not configured.':
    'მარტივი სიტყვებით ახსნას ენობრივი მოდელი სჭირდება, რომელიც არ არის დაყენებული.', // one term: ენობრივი მოდელი
  'written by {model} from the figures above — it adds none of its own':
    'დაწერილია ზემოთ მოცემული ციფრებიდან (ენობრივი მოდელი: {model}) — საკუთარს არაფერს ამატებს',
  '(English)': '(ინგლისურად)',
  // two methods side by side
  'left': 'მარცხნივ',
  'right': 'მარჯვნივ',
  // the trend card's scored call
  '✓ matched — it actually rose': '✓ დაემთხვა — სინამდვილეში გაიზარდა',
  '✓ matched — it actually fell': '✓ დაემთხვა — სინამდვილეში შემცირდა',
  '✗ missed — it actually rose': '✗ ააცდინა — სინამდვილეში გაიზარდა',
  '✗ missed — it actually fell': '✗ ააცდინა — სინამდვილეში შემცირდა',
  // the car picker
  'No car matches “{query}”. Try just the model, like sonata.':
    'მანქანა ვერ მოიძებნა: „{query}“. სცადეთ მხოლოდ მოდელი, მაგალითად sonata.',
};
