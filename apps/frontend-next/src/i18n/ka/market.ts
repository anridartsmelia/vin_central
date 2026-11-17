/**
 * Georgian for Market and Track record.
 * Owner: WP5 (stage B). Covers features/{market,volume,compare,simulate,explain}/**,
 * ui/{ReplayChart,PathFan,HorizonChart,RolloutStrip}.tsx and lib/words.ts.
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 * Every draft a native speaker must confirm carries a trailing  // [native]  comment
 * (decision D3; WP11 lists them in docs/ka-terms-review.md).
 * No case suffix is glued after a {placeholder} (spec 9.2): label constructions only.
 *
 * Terminology (spec 8.3, 8.4): method = მეთოდი (never "model" for a forecaster);
 * body type = ძარის ტიპი; 8 in 10 = 10-დან 8; overall error = საერთო ცდომილება;
 * typical miss = ტიპური აცდენა; against repeating last month = ბოლო თვის
 * გამეორებასთან შედარებით; too close to call = ძნელი სათქმელია.
 */
export const MARKET: Record<string, string> = {
  // ---- 8.3 terminology fix over a legacy key (i18n:check prints it as an override)
  'Typical miss': 'ტიპური აცდენა', // [native]

  // ---- body types (lib/words.ts segmentName; also read by the Car pages)
  'Sedan': 'სედანი', // [native]
  'SUV': 'ჯიპი (SUV)', // [native]
  'Compact SUV': 'კომპაქტური ჯიპი', // [native]
  'Compact Sedan': 'კომპაქტური სედანი', // [native]
  'Large SUV': 'დიდი ჯიპი', // [native]
  'Mini-VAN': 'მინივენი', // [native]

  // ---- direction words (forward.ts)
  'Rising': 'იზრდება',
  'Falling': 'ეცემა',
  'Flat': 'უცვლელია',
  'Too close to call': 'ძნელი სათქმელია', // [native]
  // Legacy lib/ka.ts has these on one line, where the checker cannot see them.
  'falling': 'ეცემა',
  'flat': 'უცვლელია',

  // ---- Market page
  'How many cars will sell?': 'რამდენი მანქანა გაიყიდება?',
  'Next {n} months: {from} - {to}': 'მომდევნო {n} თვე: {from} - {to}',
  'Forecast for': 'პროგნოზი', // [native]
  'The whole market, or one body type.': 'მთელი ბაზარი ან ძარის ერთი ტიპი.',
  'Only the levels the live forecast covers are listed. Single car models are not forecast yet.':
    'ჩამოთვლილია მხოლოდ ის დონეები, რასაც ცოცხალი პროგნოზი ფარავს. ცალკეული მოდელების პროგნოზი ჯერ არ კეთდება.', // [native]
  'Cars arriving': 'შემომავალი მანქანები',
  'Cars arriving: we forecast them too.': 'შემომავალი მანქანები: მათაც ვაპროგნოზებთ.', // [native]
  'Cars arriving: we already know them.': 'შემომავალი მანქანები: უკვე ვიცით.',
  'A live forecast cannot know which cars will be listed next month: they are still at auction or on a ship. So it forecasts them too, and its test record is the one where arrivals were forecast as well.':
    'ცოცხალმა პროგნოზმა ვერ იცის, რომელი მანქანები გამოვა გასაყიდად მომავალ თვეში: ისინი ჯერ აუქციონზე ან გემზე არიან. ამიტომ მათაც აპროგნოზებს, და მისი შემოწმების შედეგი ისაა, სადაც ჩამოსვლებიც საპროგნოზო იყო.', // [native]
  'the whole market': 'მთელი ბაზარი',
  'The whole market': 'მთელი ბაზარი',
  'Whole market, next {n} months': 'მთელი ბაზარი, მომდევნო {n} თვე',
  'the forecast for the whole market': 'მთელი ბაზრის პროგნოზი',
  'Loading the forecast': 'პროგნოზი იტვირთება',
  'the list of body types': 'ძარის ტიპების სია',
  'How good are these forecasts?': 'რამდენად კარგია ეს პროგნოზები?',
  'Track record': 'წარსული შედეგები', // [native]
  'How the same methods did on months that have already happened.':
    'როგორ იმუშავეს იმავე მეთოდებმა უკვე გასულ თვეებზე.',
  'Show me how to read a forecast': 'მაჩვენე, როგორ წავიკითხო პროგნოზი', // [native]

  // ---- the forward verdict (ForwardVerdict.tsx)
  'About': 'დაახლოებით',
  'cars a month': 'მანქანა თვეში',
  'against the last {n} months': 'ბოლო {n} თვესთან შედარებით',
  'See the forecast chart': 'პროგნოზის გრაფიკის ნახვა',
  'Why this level?': 'რატომ ეს დონე?',
  '8 in 10: {lo} - {hi} a month': '10-დან 8: თვეში {lo} - {hi}',
  'that sales climb:': 'რომ გაყიდვები გაიზრდება:', // [native]
  'This is about months no test has seen yet.':
    'ეს ეხება თვეებს, რომლებიც ჯერ არცერთ შემოწმებას არ უნახავს.', // [native]

  // ---- forward warnings (forward.ts WARNING_TEXT): never folded
  'In testing, its 8-in-10 range caught only {n} in 100 real months: the real range is wider than the one shown.':
    'შემოწმებისას მისმა 10-დან 8-ის დიაპაზონმა 100 რეალური თვიდან მხოლოდ {n} დაიჭირა: რეალური დიაპაზონი ნაჩვენებზე ფართოა.', // [native]
  'In testing, this method did worse than simply repeating last month.':
    'შემოწმებისას ეს მეთოდი ბოლო თვის უბრალო გამეორებაზე უარესი იყო.', // [native]
  'In testing, its rising-or-falling call was right {n} times in 100: no better than a coin toss, so we do not call a direction.':
    'შემოწმებისას მისი ზრდა-კლების პროგნოზი სწორი იყო 100 შემთხვევიდან {n} შემთხვევაში: მონეტის აგდებაზე უკეთესი არ არის, ამიტომ მიმართულებას არ ვასახელებთ.', // [native]
  'Its test record could not be loaded, so how often it was right is not shown.':
    'მისი შემოწმების შედეგები ვერ ჩაიტვირთა, ამიტომ არ ჩანს, რამდენად ხშირად იყო მართალი.', // [native]
  'The arrivals forecast and recent sales disagree about the level by more than we allow: treat this as a warning about the arrivals data, not about demand.':
    'ჩამოსვლების პროგნოზი და ბოლო გაყიდვები დონეზე დასაშვებზე მეტად განსხვავდება: ეს ჩამოსვლების მონაცემების გაფრთხილებაა და არა მოთხოვნის.', // [native]
  'One method in this forecast could not run, and a simpler one stood in for it.':
    'ამ პროგნოზში ერთი მეთოდი ვერ გაეშვა და მის ნაცვლად უფრო მარტივმა იმუშავა.', // [native]

  // ---- forecast chart (ForwardChart.tsx)
  'Sales: the last {h} months and the next {n}': 'გაყიდვები: ბოლო {h} თვე და მომდევნო {n}',
  'Sales in {scope}: {last} cars in {lastMonth}. Most likely about {n} a month from {from} to {to}.':
    'გაყიდვები ({scope}): {lastMonth} — {last} მანქანა. ყველაზე სავარაუდოდ თვეში დაახლოებით {n}, პერიოდი: {from} – {to}.', // [native]
  '8 in 10, low end': '10-დან 8, ქვედა ზღვარი',
  '8 in 10, high end': '10-დან 8, ზედა ზღვარი',
  'cars that actually sold, from our own records': 'ნამდვილად გაყიდული მანქანები, ჩვენი ჩანაწერებიდან',
  'the middle of all the simulated futures, month by month': 'ყველა სიმულირებული მომავლის შუა, თვიდან თვემდე', // [native]
  '8 in 10 of the simulated futures land inside this band': 'სიმულირებული მომავლების 10-დან 8 ამ ზოლში ხვდება', // [native]
  'How to read the forecast chart': 'როგორ წავიკითხოთ პროგნოზის გრაფიკი',
  'The solid grey line is cars that actually sold, month by month, from our own records.':
    'მყარი ნაცრისფერი ხაზი ნამდვილად გაყიდული მანქანებია, თვიდან თვემდე, ჩვენი ჩანაწერებიდან.',
  'The upright line marked “today” is where the data ends. Everything to its right is a forecast.':
    'ვერტიკალური ხაზი წარწერით „დღეს“ აღნიშნავს, სად მთავრდება მონაცემები. მის მარჯვნივ ყველაფერი პროგნოზია.',
  'The dashed blue line is the most likely figure for each month: the middle of all the simulated futures.':
    'წყვეტილი ლურჯი ხაზი თითოეული თვის ყველაზე სავარაუდო მაჩვენებელია: ყველა სიმულირებული მომავლის შუა.', // [native]
  'The soft blue band is where 8 in 10 of the simulated futures land. A wide band means the forecast is unsure, not that sales will swing that much.':
    'ღია ლურჯი ზოლი ის ადგილია, სადაც სიმულირებული მომავლების 10-დან 8 ხვდება. ფართო ზოლი ნიშნავს, რომ პროგნოზი დარწმუნებული არ არის, და არა იმას, რომ გაყიდვები ამდენით შეიცვლება.', // [native]
  'In testing, these bands were often too narrow: the sheet behind each number says how often real months landed inside them.':
    'შემოწმებისას ეს ზოლები ხშირად ზედმეტად ვიწრო იყო: თითოეული რიცხვის ახსნა გეტყვით, რამდენად ხშირად მოხვდა მათში რეალური თვეები.', // [native]

  // ---- body-type list, regime row (BodyTypeList.tsx, RegimeRow.tsx)
  'This copy of the data has no forecast by body type.': 'მონაცემების ამ ასლში ძარის ტიპის მიხედვით პროგნოზი არ არის.',
  'Could not load this forecast. Open it to try again.': 'ეს პროგნოზი ვერ ჩაიტვირთა. გახსენით, რომ თავიდან სცადოთ.',
  'about {n} cars a month': 'დაახლოებით {n} მანქანა თვეში',
  '{c} against the last {n} months': '{c} ბოლო {n} თვესთან შედარებით',
  '{n} in 100 that sales climb': '100-დან {n}, რომ გაყიდვები გაიზრდება', // [native]
  'Market status': 'ბაზრის მდგომარეობა',
  'Checking…': 'მოწმდება…',
  'Could not load the market-change detector.': 'ბაზრის ცვლილების დეტექტორი ვერ ჩაიტვირთა.',
  'a possible change': 'შესაძლო ცვლილება', // [native]
  'no sign of a change': 'ცვლილების ნიშანი არ ჩანს', // [native]
  'a possible change since {m}': 'შესაძლო ცვლილება; დასაწყისი: {m}', // [native]
  'no sign of a change since {m}': 'ცვლილების ნიშანი არ ჩანს; მშვიდი პერიოდის დასაწყისი: {m}', // [native]
  'Two detectors watch for the market shifting to a new level. Tap for how they work and how late they are.':
    'ორი დეტექტორი ადევნებს თვალს, ხომ არ გადავიდა ბაზარი ახალ დონეზე. შეეხეთ, რომ ნახოთ, როგორ მუშაობენ და რამდენად აგვიანებენ.', // [native]

  // ---- body type / model pages (SegmentPage.tsx)
  '{seg}: next {n} months': '{seg}: მომდევნო {n} თვე',
  '{seg}, next {n} months': '{seg}, მომდევნო {n} თვე',
  'the forecast for {seg}': 'პროგნოზი: {seg}',
  '{car}: next 4 months': '{car}: მომდევნო 4 თვე',
  'Where {seg} is heading': 'საით მიდის: {seg}', // [native]
  'the list of forecasts': 'პროგნოზების სია',
  'Car models in it, most sold first': 'მასში შემავალი მოდელები, ყველაზე გაყიდვადი პირველად', // [native]
  'the car models in it': 'მასში შემავალი მოდელები',
  'We have no car models recorded with this body type.': 'ამ ძარის ტიპით ჩაწერილი მოდელები არ გვაქვს.',
  'Its price and time to sell': 'მისი ფასი და გაყიდვის ვადა',
  'We forecast whole body types, not single models: each model opens its price and time to sell.':
    'ჩვენ ძარის მთელ ტიპებს ვაპროგნოზებთ და არა ცალკეულ მოდელებს: თითოეული მოდელი ხსნის თავის ფასს და გაყიდვის ვადას.', // [native]
  'More models': 'მეტი მოდელი',
  'This model is not in the forecast list of this copy of the data.':
    'ეს მოდელი მონაცემების ამ ასლის საპროგნოზო სიაში არ არის.',
  'We do not forecast single car models yet. The live forecast covers the whole market and each body type.':
    'ცალკეული მოდელების პროგნოზს ჯერ არ ვაკეთებთ. ცოცხალი პროგნოზი ფარავს მთელ ბაზარს და ძარის თითოეულ ტიპს.',
  'There is no forecast for this body type. These are the ones we forecast:':
    'ამ ძარის ტიპისთვის პროგნოზი არ არის. აი, რისი პროგნოზიც გვაქვს:',

  // ---- number sheets (numbers.ts)
  'not shown: in testing the up-or-down call was no better than a coin toss':
    'არ არის ნაჩვენები: შემოწმებისას ზრდა-კლების პროგნოზი მონეტის აგდებაზე უკეთესი არ იყო', // [native]
  'In testing, its 8-in-10 range caught {n} in 100 real months.':
    'შემოწმებისას მისმა 10-დან 8-ის დიაპაზონმა 100 რეალური თვიდან {n} დაიჭირა.', // [native]
  'It was typically off by {miss} of the cars sold.': 'ტიპური აცდენა იყო გაყიდული მანქანების {miss}.', // [native]
  'Overall error: off by about {n} cars a month.': 'საერთო ცდომილება: დაახლოებით {n} მანქანა თვეში.',
  'It clearly beat simply repeating last month.': 'აშკარად აჯობა ბოლო თვის უბრალო გამეორებას.', // [native]
  'It did clearly worse than simply repeating last month.': 'აშკარად უარესი იყო, ვიდრე ბოლო თვის უბრალო გამეორება.', // [native]
  'It could not be told apart from simply repeating last month.': 'ბოლო თვის უბრალო გამეორებისგან ვერ განვასხვავეთ.',
  'On the full test it ranked {rank} of {of}. The leader there was {leader}.':
    'სრულ შემოწმებაზე ადგილი: {rank} / {of}. ლიდერი: {leader}.',
  'This is about months no test has seen yet: the newest tested forecast date is {m}.':
    'ეს ეხება თვეებს, რომლებიც ჯერ არცერთ შემოწმებას არ უნახავს: უახლესი შემოწმებული საპროგნოზო თარიღი: {m}.', // [native]
  'Sales from our own records, {from} to {to}.': 'გაყიდვები ჩვენი ჩანაწერებიდან, პერიოდი: {from} – {to}.',
  'Cars arriving are forecast too: the cars that will be listed are still at auction or on a ship.':
    'შემომავალი მანქანებიც საპროგნოზოა: მანქანები, რომლებიც გასაყიდად გამოვა, ჯერ აუქციონზე ან გემზე არიან.', // [native]
  'Tested on {n} past forecast dates, {from} to {to}, with arrivals forecast too.':
    'შემოწმებულია წარსულ საპროგნოზო თარიღებზე (რაოდენობა: {n}; პერიოდი: {from} – {to}), ჩამოსვლების პროგნოზითაც.', // [native]
  'Most likely cars sold a month over the next {n} months - made by {m} - {level}':
    'ყველაზე სავარაუდო თვიური გაყიდვები მომდევნო {n} თვეში - მეთოდი: {m} - {level}',
  'Most likely total over the {n} months': 'ყველაზე სავარაუდო ჯამი {n} თვეში',
  'the middle of the simulated totals, so it need not equal the months added up':
    'სიმულირებული ჯამების შუა, ამიტომ შეიძლება არ უდრიდეს თვეების ჯამს', // [native]
  'A month': 'თვეში',
  'the total divided by {n}': 'ჯამი, გაყოფილი თვეების რაოდენობაზე ({n})',
  '8 in 10 of the simulated futures average between {lo} and {hi} cars a month.':
    'სიმულირებული მომავლების 10-დან 8-ში თვიური საშუალო ამ ფარგლებშია: {lo} - {hi} მანქანა.', // [native]
  'Cars sold a month, next {n} months': 'თვიური გაყიდვები, მომდევნო {n} თვე',
  'The most likely number of cars sold a month in {scope}, {from} to {to}.':
    'ყველაზე სავარაუდო თვიური გაყიდვები ({scope}), პერიოდი: {from} – {to}.',
  '{n} months ahead is how far every method here was tested.':
    'აქ ყველა მეთოდი შემოწმდა ამდენი თვით წინ: {n}.', // [native]
  'Chance that sales climb over the next {n} months - made by {m} - {level}':
    'გაყიდვების ზრდის შანსი მომდევნო {n} თვეში - მეთოდი: {m} - {level}',
  'Chance that sales climb - not shown: in testing the up-or-down call was no better than a coin toss':
    'გაყიდვების ზრდის შანსი - არ არის ნაჩვენები: შემოწმებისას ზრდა-კლების პროგნოზი მონეტის აგდებაზე უკეთესი არ იყო', // [native]
  'In testing, its rising-or-falling call was right {n} times in 100.':
    'შემოწმებისას მისი ზრდა-კლების პროგნოზი სწორი იყო 100 შემთხვევიდან {n} შემთხვევაში.', // [native]
  'Chance sales climb, next {n} months': 'გაყიდვების ზრდის შანსი, მომდევნო {n} თვე',
  'Of {n} simulated futures for {scope}, the share in which sales climb across the months. A path that barely moves counts as flat, not rising.':
    'სიმულირებული მომავლებიდან (სულ {n}; {scope}) იმათი წილი, რომლებშიც გაყიდვები თვეების განმავლობაში იზრდება. გზა, რომელიც ძლივს იცვლება, უცვლელად ითვლება და არა მზარდად.', // [native]
  'Likely at 65 in 100 or more, unlikely at 35 or fewer, and too close to call in between.':
    '„სავარაუდოა“ 100-დან 65 ან მეტისას, „ნაკლებად სავარაუდოა“ 35 ან ნაკლებისას, შუაში კი „ძნელი სათქმელია“.', // [native]
  'Simulated futures': 'სიმულირებული მომავლები', // [native]
  'Futures in which sales climb': 'მომავლები, რომლებშიც გაყიდვები იზრდება', // [native]
  'Out of 100': '100-დან',
  'The next {n} months against the last {n} complete months - made by {m} - {level}':
    'მომდევნო {n} თვე ბოლო {n} სრულ თვესთან შედარებით - მეთოდი: {m} - {level}',
  'Sold in the last {n} complete months': 'გაიყიდა ბოლო {n} სრულ თვეში',
  'Most likely in the next {n} months': 'ყველაზე სავარაუდოდ მომდევნო {n} თვეში',
  'Change': 'ცვლილება',
  'Next {n} months against the last {n}': 'მომდევნო {n} თვე ბოლო {n} თვესთან შედარებით',
  'The most likely sales in {scope} over the next {n} months, against what sold from {from} to {to}.':
    'ყველაზე სავარაუდო გაყიდვები ({scope}) მომდევნო {n} თვეში, შედარებით იმასთან, რაც გაიყიდა პერიოდში {from} – {to}.', // [native]
  'There are not enough complete months before the forecast to compare against.':
    'პროგნოზამდე შესადარებლად საკმარისი სრული თვეები არ არის.',
  '{r} - {word}': '{r} - {word}',
  'better': 'უკეთესი',
  'worse': 'უარესი',
  '{score} of {m}': '{score} (მეთოდი: {m})',
  '{m}: {score}': '{m}: {score}',
  'Averaged over every month tested since {m}, the same months for every method.':
    'საშუალო ყველა შემოწმებულ თვეზე, დასაწყისი: {m}; ყველა მეთოდისთვის ერთი და იგივე თვეები.', // [native]
  'Averaged over every month tested, the same months for every method.':
    'საშუალო ყველა შემოწმებულ თვეზე; ყველა მეთოდისთვის ერთი და იგივე თვეები.', // [native]
  'For one forecast date, {m}, and the four months after it.':
    'ერთი საპროგნოზო თარიღისთვის ({m}) და მისი მომდევნო ოთხი თვისთვის.',
  'This is a measured score, not a forecast. The level beside it is how far this method can be trusted, judged by its own scores.':
    'ეს გაზომილი შეფასებაა და არა პროგნოზი. მის გვერდით დონე გვიჩვენებს, რამდენად შეიძლება ამ მეთოდის ნდობა, მისივე შეფასებების მიხედვით.', // [native]
  'Cars we expected to sell in those 4 months': 'მანქანები, რომელთა გაყიდვასაც იმ 4 თვეში ველოდით',
  'Cars that actually sold in those 4 months': 'მანქანები, რომლებიც იმ 4 თვეში ნამდვილად გაიყიდა',
  'How far off we were': 'რამდენით შევცდით',
  '{what} - pretending it was {m} - made by {method}': '{what} - თითქოს ახლა იყოს {m} - მეთოდი: {method}', // [native]
  'Pretending it was {m}, {method} was asked for the next four months. These months have since happened, so the forecast can be checked.':
    'თითქოს ახლა იყოს {m}: მეთოდს ({method}) ვთხოვეთ მომდევნო ოთხი თვის პროგნოზი. ეს თვეები უკვე გავიდა, ამიტომ პროგნოზის შემოწმება შეიძლება.', // [native]
  'We expected to sell': 'ველოდით გაყიდვას',
  'Actually sold': 'ნამდვილად გაიყიდა',
  'more than sold is positive, fewer is negative': 'გაყიდულზე მეტი დადებითია, ნაკლები — უარყოფითი',
  'On this one forecast date it was typically off by {miss} of the cars sold.':
    'ამ ერთ საპროგნოზო თარიღზე ტიპური აცდენა იყო გაყიდული მანქანების {miss}.', // [native]
  'Cars sold in {m}, as forecast - made by {method}': 'გაყიდული მანქანები ({m}), პროგნოზით - მეთოდი: {method}',
  'Cars sold in {m}, as forecast': 'გაყიდული მანქანები ({m}), პროგნოზით',
  'Every line comes from the calculation itself: cars on the lot that month, the share that sells, and the cars sold.':
    'ყოველი ხაზი თავად გამოთვლიდან მოდის: იმ თვეს მოედანზე მყოფი მანქანები, გაყიდული წილი და გაყიდული მანქანები.', // [native]

  // ---- Market tour (tour.ts)
  'Pick what to forecast': 'აირჩიეთ, რისი პროგნოზი გნებავთ',
  'The whole market, or one body type. Only the levels we actually forecast are offered.':
    'მთელი ბაზარი ან ძარის ერთი ტიპი. შემოთავაზებულია მხოლოდ ის დონეები, რასაც ნამდვილად ვაპროგნოზებთ.',
  'The answer first': 'ჯერ პასუხი',
  'Which way sales are heading over the next four months, how sure we are, and about how many cars a month. Tap any number to see how it was made.':
    'საით მიდის გაყიდვები მომდევნო ოთხ თვეში, რამდენად დარწმუნებული ვართ და დაახლოებით რამდენი მანქანა თვეში. შეეხეთ ნებისმიერ რიცხვს, რომ ნახოთ, როგორ გამოითვალა.',
  'A chance, not a promise': 'შანსი და არა დაპირება',
  'Out of every simulated future, how many in 100 see sales climb. Between 35 and 65 we call it too close to call.':
    'ყველა სიმულირებული მომავლიდან 100-დან რამდენში იზრდება გაყიდვები. 35-სა და 65-ს შორის ვამბობთ, რომ ძნელი სათქმელია.', // [native]
  'The chart behind it': 'გრაფიკი პასუხის უკან',
  'Solid is what sold. Dashed is the most likely path from today, inside the band where 8 in 10 futures land.':
    'მყარი ხაზი გაყიდულია. წყვეტილი ყველაზე სავარაუდო გზაა დღეიდან, ზოლის შიგნით, სადაც მომავლების 10-დან 8 ხვდება.', // [native]
  'Each body type': 'ძარის თითოეული ტიპი',
  'One line per body type. Tap one for its own forecast and the car models in it.':
    'თითო სტრიქონი ძარის ყოველი ტიპისთვის. შეეხეთ, რომ ნახოთ მისი პროგნოზი და მასში შემავალი მოდელები.',
  'Check the record': 'შეამოწმეთ წარსული შედეგები',
  'No test can check months that have not happened yet. This row shows how the same methods did on past months.':
    'ვერცერთი შემოწმება ვერ შეამოწმებს თვეებს, რომლებიც ჯერ არ დამდგარა. ეს სტრიქონი აჩვენებს, როგორ იმუშავეს იმავე მეთოდებმა წარსულ თვეებზე.',

  // ---- Track record (TrackRecordPage.tsx, VolumeTab.tsx)
  'Check a past month': 'შეამოწმეთ წარსული თვე',
  'the track record': 'წარსული შედეგები',
  'Pick any month in the last three years. We wind the clock back to it, hide everything that happened afterwards, and ask the method for the next four months. Then we show what it said next to what the market actually did.':
    'აირჩიეთ ნებისმიერი თვე ბოლო სამი წლიდან. საათს უკან ვაბრუნებთ, ვმალავთ ყველაფერს, რაც შემდეგ მოხდა, და მეთოდს ვთხოვთ მომდევნო ოთხი თვის პროგნოზს. შემდეგ ვაჩვენებთ, რა თქვა მან და რა გააკეთა ბაზარმა სინამდვილეში.',
  'Pretend it is {m}': 'წარმოიდგინეთ, რომ ახლა არის: {m}', // [native]
  'How would we have done on {w}?': 'როგორ ვიმუშავებდით? პერიოდი: {w}', // [native]
  'Slide to pick a month.': 'გადაწიეთ თვის ასარჩევად.',
  'The method is shown only what was known up to this month, then asked for the next four. Those months have since happened, so its answer can be checked.':
    'მეთოდს ვაჩვენებთ მხოლოდ იმას, რაც ამ თვემდე იყო ცნობილი, და ვთხოვთ მომდევნო ოთხ თვეს. ეს თვეები უკვე გავიდა, ამიტომ მისი პასუხის შემოწმება შეიძლება.',
  'Only methods with test results are listed.': 'ჩამოთვლილია მხოლოდ შემოწმების შედეგების მქონე მეთოდები.',
  'Whether the method was told how many cars would be listed.': 'უთხრეს თუ არა მეთოდს, რამდენი მანქანა გამოვიდოდა გასაყიდად.', // [native]
  'we already know them': 'უკვე ვიცით',
  'we forecast them too': 'მათაც ვაპროგნოზებთ', // [native]
  'What we would have said, and what happened': 'რას ვიტყოდით და რა მოხდა',
  'How we make sure the method cannot cheat': 'როგორ ვრწმუნდებით, რომ მეთოდი ვერ მოიტყუებს',
  'this past forecast': 'ეს წარსული პროგნოზი',
  'How the methods compare': 'მეთოდების შედარება',
  'the method comparison': 'მეთოდების შედარება',
  'No method has results at this level yet.': 'ამ დონეზე ჯერ არცერთ მეთოდს არ აქვს შედეგები.',
  'How it gets worse further ahead': 'როგორ უარესდება უფრო შორს', // [native]
  'the error by months ahead': 'ცდომილება თვეების მიხედვით',
  'Compare two methods side by side': 'ორი მეთოდის გვერდიგვერდ შედარება',
  'Paths and stock': 'გზები და მარაგი', // [native]
  'The method plays the period out 500 times over. Forty of those runs are drawn here, chosen to span the full spread, and then the band they add up to.':
    'მეთოდი ამ პერიოდს 500-ჯერ ათამაშებს. აქ მათგან ორმოცია დახატული, ისე შერჩეული, რომ მთელ გაბნევას მოიცავდეს, და შემდეგ ზოლი, რომელსაც ისინი ქმნიან.', // [native]
  'What pushed the number': 'რამ განსაზღვრა რიცხვი',
  'the explanation': 'ახსნა',
  'The two detectors that watch for the market shifting to a new level moved to Signals.':
    'ორი დეტექტორი, რომელიც ბაზრის ახალ დონეზე გადასვლას ადევნებს თვალს, სიგნალებში გადავიდა.',
  'Overall error of each method, in cars a month, one to four months ahead. Lower is better.':
    'თითოეული მეთოდის საერთო ცდომილება, მანქანა თვეში, ერთიდან ოთხ თვემდე წინ. ნაკლები სჯობს.',
  'Pretending it was {m}, {method} expected about {fc} cars in {scope} over the next four months; {act} actually sold.':
    'თითქოს ახლა იყოს {m}: მეთოდი ({method}) მომდევნო ოთხ თვეში ელოდა დაახლოებით {fc} მანქანას ({scope}); ნამდვილად გაიყიდა {act}.', // [native]
  '{n} mo': '{n} თვე',
  'For engineers:': 'ინჟინრებისთვის:',
  'monitor': 'მონიტორი',
  'outcomes': 'შედეგები',

  // ---- leaderboard, side-by-side (compare/)
  'All of them were tested on exactly the same months, so the comparison is fair. Best at the top. Tap a heading to see what it measures, or a score to see how it was worked out.':
    'ყველა ზუსტად ერთსა და იმავე თვეებზე შემოწმდა, ამიტომ შედარება სამართლიანია. საუკეთესო ზემოთაა. შეეხეთ სათაურს, რომ ნახოთ, რას ზომავს, ან შეფასებას, რომ ნახოთ, როგორ დაითვალა.',
  'chosen above': 'ზემოთ არჩეული',
  'better than a coin toss': 'მონეტის აგდებაზე უკეთესი', // [native]
  'no better than a coin toss': 'მონეტის აგდებაზე უკეთესი არ არის', // [native]
  'The table above averages over every tested month. This shows one month, where two methods can disagree sharply even though their averages match.':
    'ზემოთ ცხრილი ყველა შემოწმებული თვის საშუალოს აჩვენებს. აქ ერთი თვეა, სადაც ორი მეთოდი შეიძლება მკვეთრად განსხვავდებოდეს, თუმცა მათი საშუალოები ემთხვევა.',
  'Method A': 'მეთოდი A',
  'Method B': 'მეთოდი B',
  'Drawn on the left.': 'ნაჩვენებია მარცხნივ.',
  'Drawn on the right.': 'ნაჩვენებია მარჯვნივ.',

  // ---- score words (lib/words.ts SCORE)
  'Against repeating last month': 'ბოლო თვის გამეორებასთან შედარებით', // [native]
  'Up-or-down calls': 'ზრდა-კლების პროგნოზები', // [native]
  'How far the whole forecast sat from what happened, in cars a month. Lower is better. It rewards being right and being honestly unsure at the same time.':
    'რამდენად შორს იყო მთელი პროგნოზი იმისგან, რაც მოხდა, მანქანა თვეში. ნაკლები სჯობს. ის აჯილდოებს სისწორესაც და პატიოსან ეჭვსაც ერთდროულად.', // [native]
  'Its error as a multiple of the error of simply repeating last month. Below 1.0x is better than that; above 1.0x is worse.':
    'მისი ცდომილება ბოლო თვის უბრალო გამეორების ცდომილებასთან შეფარდებით. 1.0x-ზე ნაკლები მასზე უკეთესია; 1.0x-ზე მეტი უარესია.', // [native]
  'How far off it typically was, as a share of the cars that actually sold. Lower is better.':
    'რამდენით ცდებოდა ჩვეულებრივ, ნამდვილად გაყიდული მანქანების წილად. ნაკლები სჯობს.',
  'How good its chances that sales rise turned out to be. A coin toss scores 0.25; lower is better.':
    'რამდენად გამართლდა მისი შანსები, რომ გაყიდვები გაიზრდება. მონეტის აგდება იღებს 0.25-ს; ნაკლები სჯობს.', // [native]
  'How many real months landed inside its 8-in-10 range. Close to 80 in 100 is right; far below means the range is too narrow.':
    'რამდენი რეალური თვე მოხვდა მის 10-დან 8-ის დიაპაზონში. 100-დან 80-თან ახლოს სწორია; ბევრად ნაკლები ნიშნავს, რომ დიაპაზონი ზედმეტად ვიწროა.', // [native]

  // ---- what pushed the number (explain/ExplainPanel.tsx)
  'the long-run trend': 'გრძელვადიანი ტრენდი',
  'the time of year (a once-a-year pattern)': 'წლის დრო (წელიწადში ერთხელ განმეორებადი ნიმუში)', // [native]
  'the time of year (a twice-a-year pattern)': 'წლის დრო (წელიწადში ორჯერ განმეორებადი ნიმუში)', // [native]
  'the time of year (a pattern {n} times a year)': 'წლის დრო (ნიმუში; გამეორება წელიწადში: {n})', // [native]
  'cars on the lot {a} to {b} months': 'მოედანზე მყოფი მანქანები: {a}–{b} თვე',
  'cars on the lot {a} months or more': 'მოედანზე მყოფი მანქანები: {a} თვე ან მეტი',
  'pushes it up': 'ზრდის',
  'pushes it down': 'ამცირებს',

  // ---- past trend call (simulate/TrendCard.tsx)
  'Out of every possible future the method played out, this is how many saw sales climb.':
    'მეთოდის მიერ გათამაშებული ყველა შესაძლო მომავლიდან ამდენში გაიზარდა გაყიდვები.', // [native]
  'sales rise': 'გაყიდვები გაიზრდება',

  // ---- charts (ui/ReplayChart, PathFan, HorizonChart, RolloutStrip)
  'what the method could see': 'რას ხედავდა მეთოდი',
  'the method’s most likely figure for each month': 'მეთოდის ყველაზე სავარაუდო მაჩვენებელი თითოეული თვისთვის',
  '8 months in 10 should land inside this': '10-დან 8 თვე ამ ზოლში უნდა მოხვდეს',
  'the method saw nothing to the right of this line': 'მეთოდს ამ ხაზის მარჯვნივ არაფერი უნახავს',
  'This is a test on the past: we stopped the method at the line, asked it for the next four months, then checked it against what the market actually did. The closer the blue and orange lines sit, the better it did.':
    'ეს წარსულზე შემოწმებაა: მეთოდი ხაზთან გავაჩერეთ, ვთხოვეთ მომდევნო ოთხი თვე და შემდეგ შევადარეთ იმას, რაც ბაზარმა სინამდვილეში გააკეთა. რაც უფრო ახლოსაა ლურჯი და ნარინჯისფერი ხაზები, მით უკეთ იმუშავა.',
  '{shown} of {n} possible futures drawn': 'დახატულია {n} შესაძლო მომავლიდან {shown}', // [native]
  'The method does not produce one answer: it plays the next four months out hundreds of times, and each faint line is one of those runs. Where the lines spread wide, the market is genuinely hard to call; where they bunch, it is not. The shaded band is a summary of these lines, which is why making it wider cannot make the forecast better.':
    'მეთოდი ერთ პასუხს არ იძლევა: ის მომდევნო ოთხ თვეს ასობითჯერ ათამაშებს და ყოველი ბაცი ხაზი ერთ-ერთი ასეთი გათამაშებაა. სადაც ხაზები ფართოდ იშლება, ბაზრის წინასწარ თქმა მართლაც რთულია; სადაც ერთად არის, არა. დაჩრდილული ზოლი ამ ხაზების შეჯამებაა, ამიტომ მისი გაფართოება პროგნოზს ვერ გააუმჯობესებს.', // [native]
  'overall error, cars a month — lower is better': 'საერთო ცდომილება, მანქანა თვეში — ნაკლები სჯობს',
  'Each line is one way of forecasting, named on the right. Lower means closer to what actually happened. The lines stay fairly flat rather than climbing: forecasting four months out is barely harder than one, because cars that do not sell this month are still on the lot next month.':
    'თითოეული ხაზი პროგნოზირების ერთი გზაა, სახელი მარჯვნივ აწერია. ნაკლები ნიშნავს უფრო ახლოს იმასთან, რაც მოხდა. ხაზები თითქმის სწორია და ზემოთ არ მიიწევს: ოთხი თვით წინ პროგნოზი ერთ თვეზე ძლივს უფრო რთულია, რადგან მანქანები, რომლებიც ამ თვეში არ გაიყიდება, მომავალ თვესაც მოედანზე დარჩება.', // [native]
  'Where each month\'s cars come from': 'საიდან მოდის ყოველი თვის მანქანები',
  'Split between carried and newly listed was not recorded for this month.':
    'ამ თვისთვის არ ჩაიწერა, რამდენი იყო გადმოყოლილი და რამდენი ახლად გამოტანილი.',
  'This is the part people do not believe from prose: the four months are not four separate guesses. Cars that do not sell in month one are still on the lot in month two, so the bars are linked. That is why a month forecast too low partly corrects itself, and why looking four months ahead is barely harder than looking one.':
    'ეს ის ნაწილია, რომელსაც სიტყვებით არავინ იჯერებს: ოთხი თვე ოთხი ცალკე ვარაუდი არ არის. მანქანები, რომლებიც პირველ თვეში არ გაიყიდა, მეორე თვესაც მოედანზეა, ამიტომ სვეტები ერთმანეთთან დაკავშირებულია. სწორედ ამიტომ ნაკლებად შეფასებული თვე ნაწილობრივ თავისით სწორდება და ოთხი თვით წინ ყურება ერთ თვეზე ძლივს უფრო რთულია.', // [native]

  // ---- UX refactor 2026-10-21 (insights): PageHeader source chip
  'Our own sales records': 'ჩვენი საკუთარი გაყიდვების ჩანაწერები', // [native]
};
