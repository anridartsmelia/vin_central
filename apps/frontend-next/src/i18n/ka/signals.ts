/**
 * Georgian for Signals (#/signals, its sheets, its tour, ui/DetectorStrip, features/emerging).
 * Owner: WP6 (stage B); WP11 in stage D. Merged by ../index.ts.
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 *
 * Every entry here is new Georgian (none is copied from lib/ka.ts), so every one is a draft
 * a native speaker must confirm before release (decision D3): each is marked // [native].
 * Terms follow spec 8.3 / 8.4: method = მეთოდი; could be luck = შეიძლება იღბალი იყოს;
 * likely / possible / unlikely = სავარაუდოა / შესაძლებელია / ნაკლებად სავარაუდოა;
 * has the market changed? = შეიცვალა თუ არა ბაზარი?; leads, not facts = მინიშნებები და არა
 * ფაქტები; months of cars on sale we watched = დაკვირვებული თვეები გასაყიდ მანქანებზე.
 * "alert" (the detector's state) is განგაში here, NOT the legacy 'Alert' = სიგნალი, which
 * collides with the page name სიგნალები: WP11 should retire the legacy pair.
 * No case suffix is glued after a {placeholder} (spec 9.2): label constructions only.
 */
export const SIGNALS: Record<string, string> = {
  // ---- page
  'What is starting to move?': 'რა იწყებს მოძრაობას ბაზარზე?', // [native]
  'Read this first': 'ჯერ ეს წაიკითხეთ', // [native]
  'Treat every row on this page as a lead to check, not a fact: the idea behind the list has not been shown to hold in our own data.':
    'ამ გვერდის ყოველი სტრიქონი შესამოწმებელი მინიშნებაა და არა ფაქტი: ჩვენს საკუთარ მონაცემებში ჯერ არ ჩანს, რომ სიის საფუძველში მდებარე იდეა მართლდება.', // [native]
  'We tested the idea behind this list on past data, and it held: faster-selling models went on to sell more. The flags themselves cannot be scored yet, so treat the rows as leads.':
    'სიის საფუძველში მდებარე იდეა წარსულ მონაცემებზე შევამოწმეთ და გამართლდა: უფრო სწრაფად გაყიდვადი მოდელები შემდეგ მეტს ყიდდნენ. თავად ნიშნების შეფასება ჯერ შეუძლებელია, ამიტომ სტრიქონები მინიშნებებად მიიღეთ.', // [native]
  'We tested the idea behind this list on past data and could not yet tell it apart from chance. Treat the rows below as leads, not facts.':
    'სიის საფუძველში მდებარე იდეა წარსულ მონაცემებზე შევამოწმეთ და ჯერ ვერ განვასხვავეთ შემთხვევითობისგან. ქვემოთ მოცემული სტრიქონები მინიშნებებად მიიღეთ და არა ფაქტებად.', // [native]
  'Not in this saved copy': 'ამ შენახულ ასლში არ არის', // [native]
  'The early-warning list needs the live server: this saved copy does not carry it. Whether the market has changed is still shown below.':
    'ადრეული გაფრთხილებების სიას ცოცხალი სერვერი სჭირდება: ეს შენახული ასლი მას არ შეიცავს. შეიცვალა თუ არა ბაზარი, ქვემოთ მაინც ჩანს.', // [native]
  'Show': 'ჩვენება', // [native]
  'How many leads you see against how many are luck': 'რამდენ მინიშნებას ხედავთ და რამდენი მათგანია იღბალი', // [native]
  'Kind': 'სახეობა', // [native]
  'Which kind of new car to look for': 'როგორი ახალი მანქანა ვეძებოთ', // [native]
  'Three ways a car can be new here: never carried before, a new shape of a familiar car, or back after a long absence.':
    'მანქანა აქ სამნაირად შეიძლება იყოს ახალი: აქამდე არასდროს გვქონია, ნაცნობი მანქანის ახალი ძარაა, ან ხანგრძლივი პაუზის შემდეგ დაბრუნდა.', // [native]
  'Loose - more leads, more of them luck': 'თავისუფალი — მეტი მინიშნება, მათგან მეტი იღბალი', // [native]
  'Balanced': 'დაბალანსებული', // [native]
  'Strict - fewer leads, some real ones missed': 'მკაცრი — ნაკლები მინიშნება, ზოგი ნამდვილი გამოგრჩებათ', // [native]
  'Loading the trend scan': 'ტენდენციების შემოწმება იტვირთება', // [native]
  '{f} of {n} checked': 'შემოწმებულია {n}, მათგან სიაშია {f}', // [native]
  'about {e} of the {n} checked would look this unusual by chance alone':
    'შემოწმებულიდან ({n}) დაახლოებით {e} ასეთივე უჩვეულოდ მხოლოდ შემთხვევით გამოჩნდებოდა', // [native]
  'about {e} of these could be chance alone': 'მათგან დაახლოებით {e} შეიძლება მხოლოდ შემთხვევითობა იყოს', // [native]
  'The closest calls are under “more”. A car near the top there is worth watching next month: two unusual months in a row are much harder to get by chance than one.':
    'ყველაზე ახლოს მყოფები განყოფილებაშია „მეტი“. იქ სიის თავში მყოფ მანქანას მომავალ თვეს ღირს თვალი ადევნოთ: ზედიზედ ორი უჩვეულო თვე შემთხვევით ბევრად უფრო ძნელად მიიღწევა, ვიდრე ერთი.', // [native]
  'not measured': 'არ გაზომილა', // [native]
  'as fast as cars of its price': 'სიჩქარე მისი ფასის მანქანებთან შედარებით', // [native]
  'could be {lo} to {hi}': 'შესაძლო დიაპაზონი: {lo} – {hi}', // [native]
  'could be luck: {word}': 'შეიძლება იღბალი იყოს: {word}', // [native]
  'More leads': 'მეტი მინიშნება', // [native]
  'Closest calls': 'ყველაზე ახლოს მყოფები', // [native]
  'How the 9 combinations look': 'როგორ გამოიყურება 9 კომბინაცია', // [native]
  'Three ways a car can be new, at three levels of caution': 'სიახლის სამი სახე, სიფრთხილის სამ დონეზე', // [native]
  'Has the market changed?': 'შეიცვალა თუ არა ბაზარი?', // [native]
  'whether the market has changed': 'შეიცვალა თუ არა ბაზარი', // [native]
  'Loading whether the market has changed': 'იტვირთება: შეიცვალა თუ არა ბაზარი', // [native]
  'Watches the share of listed cars that sell, and the share of auction buys that reach the market':
    'აკვირდება გამოტანილი მანქანების გაყიდულ წილს და აუქციონზე ნაყიდი მანქანების წილს, რომელიც ბაზრამდე აღწევს', // [native]
  'How the list is made': 'როგორ დგება სია', // [native]
  'The method, what it reads, and when not to trust it': 'მეთოდი, რა მონაცემებს კითხულობს და როდის არ უნდა ვენდოთ', // [native]
  'Show me around this page': 'ამ გვერდის დათვალიერება', // [native]

  // ---- words for codes (features/signals/words.ts, ui/DetectorStrip)
  'possible': 'შესაძლებელია', // [native]
  'not enough sales to say': 'სათქმელად საკმარისი გაყიდვა არ არის', // [native]
  'no alert': 'განგაში არ არის', // [native]
  'alert': 'განგაში', // [native]
  'confirmed': 'დადასტურებული', // [native]
  'No sign of a change': 'ცვლილების ნიშანი არ ჩანს', // [native]
  'Possible change: an alert': 'შესაძლო ცვლილება: განგაში', // [native]
  'A change is confirmed': 'ცვლილება დადასტურებულია', // [native]

  // ---- the lead sheet (number:emerging_ratio)
  'How much faster than cars of its price it sold - made by the trend detector - {level}':
    'რამდენად სწრაფად გაიყიდა მისი ფასის მანქანებთან შედარებით - ტენდენციების დეტექტორი - {level}', // [native]
  'Selling speed: {car}': 'გაყიდვის სიჩქარე: {car}', // [native]
  '{car}: {o} sold where {e} were expected for cars at this price over the same months.':
    '{car}: გაიყიდა {o}, მაშინ როცა ამ ფასის მანქანების მიხედვით იმავე თვეებში მოსალოდნელი იყო {e}.', // [native]
  'Sold in the months tested': 'გაიყიდა შემოწმებულ თვეებში', // [native]
  'Expected for cars at this price': 'მოსალოდნელი ამ ფასის მანქანების მიხედვით', // [native]
  'what the comparison cars would have sold in the same time on sale':
    'რამდენს გაყიდიდნენ შესადარებელი მანქანები გაყიდვაში ყოფნის იმავე დროში', // [native]
  'Times as fast as its price group': 'რამდენჯერ სწრაფად, ვიდრე მისი ფასის ჯგუფი', // [native]
  'not enough sales to measure': 'გასაზომად საკმარისი გაყიდვა არ არის', // [native]
  'Months of cars on sale we watched': 'დაკვირვებული თვეები გასაყიდ მანქანებზე', // [native]
  'the more there are, the more the figure can be trusted': 'რაც მეტია, მით უფრო სანდოა ციფრი', // [native]
  'Comparison cars': 'შესადარებელი მანქანები', // [native]
  'what the expected figure was worked out from; more is better':
    'რის საფუძველზეც გამოითვალა მოსალოდნელი რიცხვი; მეტი უკეთესია', // [native]
  'The evidence fits anything from {lo} to {hi} as fast. A range that reaches down to 1.0x means this could be nothing.':
    'მონაცემები ეთანხმება ნებისმიერ სიჩქარეს დიაპაზონში {lo} – {hi}. თუ დიაპაზონი 1.0x-მდე ეშვება, შეიძლება ეს არაფერი იყოს.', // [native]
  'Could be luck: {word}. That allows for how many models were checked: {n}.':
    'შეიძლება იღბალი იყოს: {word}. ეს ითვალისწინებს, რამდენი მოდელი შემოწმდა: {n}.', // [native]
  'Over the last {m} months this check ran {tests} times and raised {flags} flags, where chance alone would have raised about {chance}. None of those flags can be scored yet: judging one needs nine months of what happened next.':
    'ბოლო {m} თვის განმავლობაში: შემოწმება — {tests}, დასმული ნიშანი — {flags}, მაშინ როცა მხოლოდ შემთხვევითობა დაახლოებით {chance} ნიშანს მისცემდა. ამ ნიშნების შეფასება ჯერ შეუძლებელია: ერთის შესაფასებლად შემდგომი ცხრა თვის შედეგია საჭირო.', // [native]
  'The idea behind the list held on past data: the fastest-selling third of models went on to grow {a}, the slowest third {b}, across {n} model-months.':
    'სიის საფუძველში მდებარე იდეა წარსულ მონაცემებზე გამართლდა: ყველაზე სწრაფად გაყიდვადი მესამედის შემდგომი ზრდა — {a}, ყველაზე ნელის — {b}; შედარებული მოდელ-თვეები: {n}.', // [native]
  'The idea behind the list, that selling fast now comes before selling more later, is not visible in our data yet: the fastest-selling third of models went on to grow {a}, the slowest third {b}, across {n} model-months. A gap that small could be luck.':
    'სიის საფუძველში მდებარე იდეა — რომ ახლანდელ სწრაფ გაყიდვას მოგვიანებით მეტი გაყიდვა მოსდევს — ჩვენს მონაცემებში ჯერ არ ჩანს: ყველაზე სწრაფად გაყიდვადი მესამედის შემდგომი ზრდა — {a}, ყველაზე ნელის — {b}; შედარებული მოდელ-თვეები: {n}. ასეთი მცირე სხვაობა შეიძლება იღბალი იყოს.', // [native]
  'Our lot in Rustavi, to {date}: {sold} sold of {listed} listed in the months tested; {allSold} sold of {allListed} over its whole history.':
    'ჩვენი მოედანი რუსთავში (მონაცემები: {date}): შემოწმებულ თვეებში გამოტანილიდან ({listed}) გაიყიდა {sold}; მთელი ისტორიის მანძილზე გამოტანილიდან ({allListed}) გაიყიდა {allSold}.', // [native]
  'Still on the lot: {open}. Bought at auction in the last six months, not here yet: {pipe}. Different sellers behind the sales: {sellers}.':
    'ჯერ კიდევ მოედანზეა: {open}. ბოლო ექვს თვეში აუქციონზე ნაყიდი, ჯერ არ ჩამოსული: {pipe}. სხვადასხვა გამყიდველი გაყიდვების უკან: {sellers}.', // [native]
  'Sold {d} below the asking price, against {rd} for cars of its price.':
    'ფასდაკლება მოთხოვნილ ფასთან: {d}; მისი ფასის მანქანებისთვის: {rd}.', // [native]
  'Leads, not facts: the idea behind this list is not shown in our data yet.':
    'მინიშნებები და არა ფაქტები: სიის საფუძველში მდებარე იდეა ჩვენს მონაცემებში ჯერ არ ჩანს.', // [native]
  'Its range reaches down to normal speed: this could be nothing.':
    'მისი დიაპაზონი ჩვეულებრივ სიჩქარემდე ეშვება: შეიძლება ეს არაფერი იყოს.', // [native]
  'It rests on {n} sales.': 'ეყრდნობა გაყიდვების მცირე რაოდენობას: {n}.', // [native]
  'Why it looks like a lead': 'რატომ ჰგავს მინიშნებას', // [native]
  'Now: {stage}. {hint}': 'ახლა: {stage}. {hint}', // [native]

  // ---- the market sheet (number:regime)
  '{state} - made by the market break detector - {level}': '{state} - ბაზრის გარღვევის დეტექტორი - {level}', // [native]
  'Two detectors watch for a lasting shift in the market: one on the share of listed cars that sell each month, one on the share of cars bought at auction that ever reach our lot.':
    'ორი დეტექტორი ადევნებს თვალს ბაზრის ხანგრძლივ ძვრას: ერთი — გამოტანილი მანქანების თვიურ გაყიდულ წილს, მეორე — აუქციონზე ნაყიდი მანქანების წილს, რომელიც ოდესმე ჩვენს მოედანზე აღწევს.', // [native]
  'Share of listed cars that sell': 'გამოტანილი მანქანების გაყიდული წილი', // [native]
  'Share of auction buys that reach the market': 'აუქციონზე ნაყიდი მანქანების წილი, რომელიც ბაზრამდე აღწევს', // [native]
  '{name}: {state} in {m}.': '{name}: {state} (თვე: {m}).', // [native]
  '{name}: no alert in {m}; the last alert was in {last}.': '{name}: განგაში არ ყოფილა (თვე: {m}); ბოლო განგაში: {last}.', // [native]
  '{name}: no alert in {m}, nor in any month before it.': '{name}: განგაში არ ყოფილა (თვე: {m}), არც მანამდე რომელიმე თვეში.', // [native]
  'It can be read only to {m}: a month of auction buys takes about {k} months to reach the lot.':
    'ეს ხაზი მხოლოდ ამ თვემდე იკითხება: {m}. აუქციონზე ერთი თვის ნაყიდ მანქანებს მოედნამდე მისასვლელად დაახლოებით {k} თვე სჭირდება.', // [native]
  'Tested against one break we already know about: in {m} the share of auction buys that reach the market dropped sharply. The detector first raised an alert {lag} months later, and raised alerts in {pct} of the other months.':
    'შემოწმდა ერთ უკვე ცნობილ გარღვევაზე (თვე: {m}): აუქციონზე ნაყიდი მანქანების წილი, რომელიც ბაზრამდე აღწევს, მკვეთრად დაეცა. დეტექტორმა პირველი განგაში {lag} თვის შემდეგ ჩართო; დანარჩენ თვეებში განგაშის წილი: {pct}.', // [native]
  'Add the {k} months before that line can be read, and in real time a break on it shows up about {n} months late.':
    'თუ დავამატებთ {k} თვეს, სანამ ეს ხაზი წაიკითხება, რეალურ დროში მასზე გარღვევა დაახლოებით {n} თვის დაგვიანებით ჩანს.', // [native]
  'Tested against one break we already know about, in {m}: the detector has not raised an alert since.':
    'შემოწმდა ერთ უკვე ცნობილ გარღვევაზე (თვე: {m}): დეტექტორს მას შემდეგ განგაში არ ჩაურთავს.', // [native]
  'The share of listed cars that sell stayed quiet through that break, which is right: it was a supply problem, not a fall in demand.':
    'გამოტანილი მანქანების გაყიდული წილი ამ გარღვევისას მშვიდი დარჩა და ეს სწორია: ეს მიწოდების პრობლემა იყო და არა მოთხოვნის კლება.', // [native]
  'On the share of listed cars that sell, it raised alerts in: {months}.':
    'გამოტანილი მანქანების გაყიდულ წილზე განგაში ჩაირთო: {months}.', // [native]
  'Share of listed cars that sold, {m}': 'გამოტანილი მანქანების გაყიდული წილი, {m}', // [native]
  'the month is not over yet': 'თვე ჯერ არ დასრულებულა', // [native]
  'Evidence of a fall in it': 'მასში კლების მტკიცებულება', // [native]
  'Evidence of a rise in it': 'მასში ზრდის მტკიცებულება', // [native]
  'alert at {a}, confirmed at {c}': 'განგაში: {a}, დადასტურება: {c}', // [native]
  'Share of auction buys that reached the market, {m}': 'აუქციონზე ნაყიდი მანქანების წილი, რომელმაც ბაზარს მიაღწია, {m}', // [native]
  'The latest month, {m}, is not over: the data runs to {date}. Its share sold is low because the month is unfinished, so read that last point as provisional.':
    'ბოლო თვე ({m}) ჯერ არ დასრულებულა: მონაცემების ბოლო თარიღი — {date}. მისი გაყიდული წილი დაბალია, რადგან თვე დაუმთავრებელია, ამიტომ ეს ბოლო წერტილი წინასწარად მიიჩნიეთ.', // [native]
  'A change is suspected: forecasts fitted on the months before it may be off until they catch up.':
    'ცვლილების ეჭვია: მანამდელ თვეებზე მორგებული პროგნოზები შეიძლება ცდებოდეს, სანამ ახალ ვითარებას არ დაეწევიან.', // [native]
  'Our lot in Rustavi: cars listed and sold each month, {from} to {to}.':
    'ჩვენი მოედანი რუსთავში: თვიურად გამოტანილი და გაყიდული მანქანები, პერიოდი: {from} – {to}.', // [native]
  'Purchase records: cars bought at auction for Georgia, by auction month, {from} to {to}.':
    'შესყიდვების ჩანაწერები: საქართველოსთვის აუქციონზე ნაყიდი მანქანები, აუქციონის თვის მიხედვით, პერიოდი: {from} – {to}.', // [native]

  // ---- the detector chart (ui/DetectorStrip) and its "Read this chart" sheet
  'month': 'თვე', // [native]
  'share': 'წილი', // [native]
  'detector': 'დეტექტორი', // [native]
  'not over yet': 'ჯერ არ დასრულებულა', // [native]
  'known break': 'ცნობილი გარღვევა', // [native]
  'the case building up': 'დაგროვებადი მტკიცებულება', // [native]
  'rise': 'ზრდა', // [native]
  'fall': 'კლება', // [native]
  'Alert line': 'განგაშის ზღვარი', // [native]
  'Confirmed line': 'დადასტურების ზღვარი', // [native]
  'The top line is the share for each month. Shaded months are the ones where the detector suspected a shift (amber) or was confident of one (red).':
    'ზედა ხაზი თითოეული თვის წილია. დაჩრდილული თვეები ისაა, როცა დეტექტორი ძვრას ეჭვობდა (ქარვისფერი) ან მასში დარწმუნებული იყო (წითელი).', // [native]
  'The lower two lines are the evidence building up: one for a rise, one for a fall, each named at its end. When one crosses the first dashed line, the detector raises an alert; at the second dashed line, it confirms. The numbers at the left of those lines are the two bars.':
    'ქვედა ორი ხაზი დაგროვებადი მტკიცებულებაა: ერთი ზრდისთვის, მეორე კლებისთვის, თითოეულს ბოლოში სახელი აწერია. როცა ერთ-ერთი პირველ წყვეტილ ხაზს გადაკვეთს, დეტექტორი განგაშს რთავს; მეორე წყვეტილ ხაზზე — ადასტურებს. ამ ხაზების მარცხნივ მოცემული რიცხვები ეს ორი ზღვარია.', // [native]
  'The upright dashed line marks the break we already know about, in late 2022, so you can see how long the detector took to notice it.':
    'ვერტიკალური წყვეტილი ხაზი აღნიშნავს უკვე ცნობილ გარღვევას 2022 წლის ბოლოს, რომ დაინახოთ, რამდენ ხანში შეამჩნია ის დეტექტორმა.', // [native]
  'A hollow last point is a month that is not over yet: its counts are partial.':
    'ცარიელი ბოლო წერტილი ჯერ დაუსრულებელი თვეა: მისი რიცხვები არასრულია.', // [native]
  '“Read as a table” under each chart lists every month: the share, the detector state and both kinds of evidence.':
    '„ცხრილის სახით“ ყოველი დიაგრამის ქვეშ ყველა თვეს ჩამოთვლის: წილს, დეტექტორის მდგომარეობას და ორივე სახის მტკიცებულებას.', // [native]

  // ---- the track-record sheet (screen:signals_record)
  'Over the last {m} months, a model was checked {tests} times. {flags} of those checks raised a flag. Chance alone would have raised about {chance}: fewer real flags than that means the test is cautious, not that it is finding things.':
    'ბოლო {m} თვის განმავლობაში მოდელების შემოწმება — {tests}; მათგან ნიშანი დაისვა: {flags}. მხოლოდ შემთხვევითობა დაახლოებით {chance} ნიშანს მისცემდა: ამაზე ნაკლები რეალური ნიშანი იმას ნიშნავს, რომ ტესტი ფრთხილია, და არა იმას, რომ რამეს პოულობს.', // [native]
  'growth': 'ზრდა', // [native]
  'count': 'რაოდენობა', // [native]
  'Measured on {date}.': 'გაზომილია: {date}.', // [native]

  // ---- the nine combinations (features/emerging/CombinationGrid)
  'the nine combinations': 'ცხრა კომბინაცია', // [native]
  'Loading the nine combinations': 'ცხრა კომბინაცია იტვირთება', // [native]
  'about {e} by chance': 'დაახლოებით {e} — შემთხვევით', // [native]

  // ---- tour "Leads, not facts" (features/signals/tour.ts)
  'How careful': 'რამდენად ფრთხილად', // [native]
  'This card says how far the list can be trusted. Read it before the rows: today the idea behind the list is not shown in our own data.':
    'ეს ბარათი ამბობს, რამდენად შეიძლება სიას ვენდოთ. სტრიქონებამდე წაიკითხეთ: დღეს სიის საფუძველში მდებარე იდეა ჩვენს საკუთარ მონაცემებში არ ჩანს.', // [native]
  'Choose how many leads you see against how many are luck. Strict shows fewer and misses some real ones; loose shows more, and more of them are noise.':
    'აირჩიეთ, რამდენ მინიშნებას ხედავთ და რამდენი მათგანია იღბალი. მკაცრი ნაკლებს აჩვენებს და ზოგ ნამდვილს გამოტოვებს; თავისუფალი მეტს აჩვენებს და მათგან მეტი ხმაურია.', // [native]
  'At most five models that sold faster than cars of their price. Tap a row to see the counts behind it, how early the trend is, and whether it could be luck.':
    'მაქსიმუმ ხუთი მოდელი, რომელიც თავისი ფასის მანქანებზე სწრაფად გაიყიდა. შეეხეთ სტრიქონს, რომ ნახოთ მის უკან მდგარი რიცხვები, რამდენად ადრეულია ტენდენცია და შეიძლება თუ არა, იღბალი იყოს.', // [native]
  'The closest calls that did not make the list, all nine ways of defining a new car, and whether the market as a whole has changed.':
    'ყველაზე ახლოს მყოფები, რომლებიც სიაში ვერ მოხვდნენ, ახალი მანქანის განსაზღვრის ცხრავე გზა და შეიცვალა თუ არა ბაზარი მთლიანად.', // [native]

  // ---- UX refactor 2026-10-21 (insights): LoadingState subjects
  'the trend scan': 'ტენდენციების შემოწმება', // [native]
};
