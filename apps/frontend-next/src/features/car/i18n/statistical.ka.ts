/**
 * Georgian for statistical mode (2026-10-26): the mode switch on the Car page, the method line under
 * each figure, "Show the math" (features/car/StatMath.tsx), the report's note in statistical mode and
 * the Learn page "How the numbers are calculated" (features/learn/HowCalculated.tsx).
 * Self-registered by src/i18n/index.ts (features/<name>/i18n/*.ka.ts).
 *
 * Every line is a DRAFT for the native reader: // [native]. Terms follow docs/ka-terms-binding.md:
 * ფასის ფორმულა (price formula), ფასის რეგრესია (price regression), მეთოდი for a forecaster,
 * მაქსიმალური ფასი აუქციონზე (maximum bid), უსაფრთხოების მარაგი, შეკეთების რეზერვი, 10-დან 8,
 * ტიპური აცდენა, საერთო ცდომილება, polite register, no case suffix glued after a {placeholder}.
 */
export const KA: Record<string, string> = {
  // ---- the switch (CarPage ModeSwitch)
  'Figures from': 'ციფრების წყარო', // [native]
  'AI blend': 'AI ნაზავი', // [native]
  'Statistical (formula only)': 'სტატისტიკური (მხოლოდ ფორმულა)', // [native]
  'How the numbers are calculated': 'როგორ ითვლება ციფრები', // [native]
  'Every figure comes from a formula fitted on past sales: no machine learning. Each one shows its working.':
    'ყოველი ციფრი მოდის წარსულ გაყიდვებზე მორგებული ფორმულიდან: მანქანური სწავლების გარეშე. თითოეული თავის გამოთვლას აჩვენებს.', // [native]
  'The default: the most accurate methods in our tests, including machine learning for the resale.':
    'ნაგულისხმევი: ჩვენს შემოწმებებში ყველაზე ზუსტი მეთოდები, გადაყიდვის ფასისთვის მანქანური სწავლების ჩათვლით.', // [native]
  'Statistical figures are not available for this car': 'ამ მანქანისთვის სტატისტიკური ციფრები არ არის', // [native]
  'The server could not work out the statistical figures for this car. Switch to AI blend to see the default figures.':
    'სერვერმა ამ მანქანისთვის სტატისტიკური ციფრები ვერ გამოითვალა. ნაგულისხმევი ციფრების სანახავად აირჩიეთ AI ნაზავი.', // [native]
  'This server does not send statistical figures yet. Switch to AI blend to see the default figures.':
    'ეს სერვერი ჯერ სტატისტიკურ ციფრებს არ აგზავნის. ნაგულისხმევი ციფრების სანახავად აირჩიეთ AI ნაზავი.', // [native]

  // ---- the answer in statistical mode (CarAnswer)
  'Statistical mode': 'სტატისტიკური რეჟიმი', // [native]
  'No machine learning in these figures.': 'ამ ციფრებში მანქანური სწავლება არ გამოიყენება.', // [native]
  'Show the math': 'გამოთვლის ჩვენება', // [native]
  'every statistical figure on this page, with this car’s numbers': 'ამ გვერდის ყოველი სტატისტიკური ციფრი, ამ მანქანის მონაცემებით', // [native]
  'Not enough data for a statistical resale price: the price formula refuses this car and the price regression has no model or make to go on.':
    'სტატისტიკური გადაყიდვის ფასისთვის მონაცემები არ კმარა: ფასის ფორმულა ამ მანქანას არ აფასებს, ხოლო ფასის რეგრესიას არც მოდელი აქვს და არც მარკა, რომ დაეყრდნოს.', // [native]
  'not enough data for a statistical price': 'სტატისტიკური ფასისთვის მონაცემები არ კმარა', // [native]
  'not available in statistical mode': 'სტატისტიკურ რეჟიმში არ არის ხელმისაწვდომი', // [native]
  'Priced by the statistical fallback': 'შეფასებულია სტატისტიკური სათადარიგო მეთოდით', // [native]
  'The price formula gives no number for this car. {why}': 'ფასის ფორმულა ამ მანქანისთვის ციფრს არ იძლევა. {why}', // [native]
  'The price formula gives no number for this car. {why} The resale here is the price regression’s: the statistical fallback.':
    'ფასის ფორმულა ამ მანქანისთვის ციფრს არ იძლევა. {why} აქ გადაყიდვის ფასი ფასის რეგრესიისაა: სტატისტიკური სათადარიგო მეთოდი.', // [native]
  'Made by: {method}': 'მეთოდი: {method}', // [native]
  'Made by: {method} (statistical fallback)': 'მეთოდი: {method} (სტატისტიკური სათადარიგო)', // [native]
  'typical miss {m}, 8 in 10 range caught {c} in 100, tested on {n} ({date})':
    'ტიპური აცდენა {m}, 10-დან 8-ის დიაპაზონმა 100-დან {c} დაიჭირა, შემოწმდა {n} შემთხვევაზე ({date})', // [native]
  'provisional test': 'წინასწარი შემოწმება', // [native]
  'no test result for this method': 'ამ მეთოდს შემოწმების შედეგი არ აქვს', // [native]
  'not tested as a whole': 'მთლიანობაში არ შემოწმებულა', // [native]
  'the hazard method (statistical)': 'რისკის (hazard) მეთოდი (სტატისტიკური)', // [native]
  'no separate test; the same hazard method’s monthly sales forecasts are scored on the Track record':
    'ცალკე შემოწმება არ აქვს; იმავე რისკის მეთოდის თვიური გაყიდვების პროგნოზები ფასდება გვერდზე „შედეგების ისტორია“', // [native]
  'arithmetic on the figures above; not tested against deals that really happened':
    'არითმეტიკა ზემოთ მოცემულ ციფრებზე; რეალურ გარიგებებთან არ შემოწმებულა', // [native]
  'simulated from the resale and auction figures; not tested against deals that really happened':
    'იმიტირებულია გადაყიდვისა და აუქციონის ციფრებიდან; რეალურ გარიგებებთან არ შემოწმებულა', // [native]

  // ---- "Show the math" (StatMath)
  'Statistical mode is not on.': 'სტატისტიკური რეჟიმი ჩართული არ არის.', // [native]
  'Statistical mode: every figure on this page comes from a formula fitted on the company’s past sales. No machine learning is used. Each section below shows how one figure was made, with this car’s numbers.':
    'სტატისტიკური რეჟიმი: ამ გვერდის ყოველი ციფრი მოდის კომპანიის წარსულ გაყიდვებზე მორგებული ფორმულიდან. მანქანური სწავლება არ გამოიყენება. ქვემოთ ყოველი ნაწილი აჩვენებს, როგორ გამოითვალა ერთი ციფრი ამ მანქანის მონაცემებით.', // [native]
  'Not enough data: the price formula refuses this car and the price regression has no model or make to go on.':
    'მონაცემები არ კმარა: ფასის ფორმულა ამ მანქანას არ აფასებს, ხოლო ფასის რეგრესიას არც მოდელი აქვს და არც მარკა, რომ დაეყრდნოს.', // [native]
  'Formula': 'ფორმულა', // [native]
  'The price formula of the price-engine package, for this car’s model and generation.':
    'ფასის ფორმულა ფასის ფორმულის პაკეტიდან, ამ მანქანის მოდელისა და თაობისთვის.', // [native]
  '1. Fit on this model and generation': '1. მორგება ამ მოდელსა და თაობაზე', // [native]
  '{unit}: {n} sales over {m} months, {a} to {b}.': '{unit}: {n} გაყიდვა {m} თვის განმავლობაში, {a} — {b}.', // [native]
  'b1, price change per 10,000 km': 'b1: ფასის ცვლილება ყოველ 10,000 კმ-ზე', // [native]
  'b2, price change per model year': 'b2: ფასის ცვლილება გამოშვების ყოველ წელზე', // [native]
  'Yearly price trend': 'ფასის წლიური ტრენდი', // [native]
  'Sigma, how far sales scatter around the fit': 'სიგმა: რამდენად იფანტება გაყიდვები მორგებული ხაზის გარშემო', // [native]
  '2. Base: the typical car of the last 6 months (s1)': '2. საბაზისო ფასი: ბოლო 6 თვის ტიპური მანქანა (s1)', // [native]
  '{n} sales from {a} to {b}. The typical car has {km} km and is a {y}.':
    '{n} გაყიდვა, {a} — {b}. ტიპურ მანქანას აქვს {km} კმ გარბენი, გამოშვების წელი {y}.', // [native]
  'Each sale is moved to the typical car with b1 and b2; s1 is the median of those prices.':
    'ყოველი გაყიდვა ტიპურ მანქანაზე გადაიყვანება კოეფიციენტებით b1 და b2; s1 ამ ფასების მედიანაა.', // [native]
  '3. This car (s2)': '3. ეს მანქანა (s2)', // [native]
  '{d} km more than the typical car': 'ტიპურ მანქანაზე მეტი გარბენი: {d} კმ', // [native]
  '{d} km less than the typical car': 'ტიპურ მანქანაზე ნაკლები გარბენი: {d} კმ', // [native]
  'Same model year as the typical car': 'იგივე გამოშვების წელი, რაც ტიპურ მანქანას', // [native]
  '{d} year(s) older than the typical car': 'ტიპურ მანქანაზე ძველი: {d} წლით', // [native]
  '{d} year(s) newer than the typical car': 'ტიპურ მანქანაზე ახალი: {d} წლით', // [native]
  'That is below the formula’s floor, so it is raised to {v}.': 'ეს ფორმულის ქვედა ზღვარზე დაბლაა, ამიტომ აიწევა: {v}.', // [native]
  '4. Time (s3)': '4. დრო (s3)', // [native]
  'To the expected sale date, {date}: {h} months of the yearly trend, {o} in all.':
    'მოსალოდნელ გაყიდვამდე, {date}: წლიური ტრენდის {h} თვე, ჯამში {o}.', // [native]
  '{h} months of the yearly trend, {o} in all.': 'წლიური ტრენდის {h} თვე, ჯამში {o}.', // [native]
  'Range': 'დიაპაზონი', // [native]
  'About the middle half of similar sales falls in this range.': 'მსგავსი გაყიდვების დაახლოებით შუა ნახევარი ამ დიაპაზონში ხვდება.', // [native]
  'The low end the bid uses, the price 1 in 4 similar cars sold below: {v}.':
    'ქვედა ზღვარი, რომელსაც მაქსიმალური ფასი იყენებს — ფასი, რომელზე დაბლაც მსგავსი მანქანების ყოველი მეოთხე გაიყიდა: {v}.', // [native]
  'At 6 months, the formula’s own horizon: {v} ({lo} … {hi}).': '6 თვეში, ფორმულის საკუთარ ჰორიზონტზე: {v} ({lo} … {hi}).', // [native]
  'The coefficients are shown rounded; the arithmetic uses them unrounded.':
    'კოეფიციენტები ჩვენებისთვის დამრგვალებულია; გამოთვლა მათ დაუმრგვალებლად იყენებს.', // [native]
  'This is the figure on the page.': 'ეს არის გვერდზე ნაჩვენები ციფრი.', // [native]
  'Check: this differs from the figure on the page by more than $1.': 'შემოწმება: ეს გვერდზე ნაჩვენებ ციფრს ერთ დოლარზე მეტით სცდება.', // [native]
  'Warnings from the price formula': 'ფასის ფორმულის გაფრთხილებები', // [native]
  'None for this car.': 'ამ მანქანისთვის არცერთი.', // [native]
  'No number:': 'ციფრი არ არის:', // [native]
  'Warning:': 'გაფრთხილება:', // [native]
  'The price formula gives no number here.': 'ფასის ფორმულა აქ ციფრს არ იძლევა.', // [native]
  'Too few sales of this model and generation: {s} over {m} months, {b} in the last 6. The formula needs 80 over 12 months and 15 in the last 6.':
    'ამ მოდელისა და თაობის გაყიდვები ძალიან ცოტაა: {s} გაყიდვა {m} თვეში, ბოლო 6 თვეში {b}. ფორმულას სჭირდება 80 გაყიდვა 12 თვეში და 15 ბოლო 6 თვეში.', // [native]
  'Too few sales of this model and generation for the formula.': 'ამ მოდელისა და თაობის გაყიდვები ფორმულისთვის ძალიან ცოტაა.', // [native]
  'The formula needs the year and the mileage; one of them is not known or outside the range it is fitted on.':
    'ფორმულას სჭირდება წელი და გარბენი; ერთ-ერთი უცნობია ან იმ დიაპაზონის გარეთაა, რომელზეც ფორმულაა მორგებული.', // [native]
  'This model and generation is not in the formula’s list.': 'ეს მოდელი და თაობა ფორმულის სიაში არ არის.', // [native]
  'The price formula gives no number for this car, so the price regression prices it: the statistical fallback.':
    'ფასის ფორმულა ამ მანქანისთვის ციფრს არ იძლევა, ამიტომ მას ფასის რეგრესია აფასებს: სტატისტიკური სათადარიგო მეთოდი.', // [native]
  'Term': 'წევრი', // [native]
  'This car': 'ეს მანქანა', // [native]
  'Effect on price': 'გავლენა ფასზე', // [native]
  'Base level of the equation': 'განტოლების საბაზისო დონე', // [native]
  'All terms together': 'ყველა წევრი ერთად', // [native]
  'Correction by its own errors, {b} months ahead': 'შესწორება საკუთარი შეცდომებით, {b} თვით წინ', // [native]
  'Median at {date}: {v}. 8 in 10: {lo} … {hi}.': 'მედიანა, {date}: {v}. 10-დან 8: {lo} … {hi}.', // [native]
  'Each effect multiplies the price: an effect of {e} means × {k}. Fitted on the last {n} months of sales.':
    'თითოეული ეფექტი ფასს ამრავლებს: ეფექტი {e} ნიშნავს × {k}. მორგებულია ბოლო {n} თვის გაყიდვებზე.', // [native]
  'Age at the sale date': 'ასაკი გაყიდვის დღეს', // [native]
  'Market trend': 'ბაზრის ტრენდი', // [native]
  'Model and generation': 'მოდელი და თაობა', // [native]
  'Customs': 'განბაჟება', // [native]
  '{y} years': '{y} წელი', // [native]
  '{km} km': '{km} კმ', // [native]
  '{km} km (from its age)': '{km} კმ (ასაკის მიხედვით)', // [native]
  '{m} months on': 'წინ {m} თვე', // [native]
  '{v} (not seen in the sales)': '{v} (გაყიდვებში არ გვხვდება)', // [native]
  'Odometer, miles': 'ოდომეტრი, მილი', // [native]
  'private seller': 'კერძო გამყიდველი', // [native]
  'cleared': 'განბაჟებული', // [native]
  'Median {v}.': 'მედიანა {v}.', // [native]
  'Median {v}. 8 in 10: {lo} … {hi}.': 'მედიანა {v}. 10-დან 8: {lo} … {hi}.', // [native]
  'No time-to-sell estimate for this model: no sale of it in the last 24 months.':
    'ამ მოდელისთვის გაყიდვის ვადის შეფასება არ არის: ბოლო 24 თვეში ის არ გაყიდულა.', // [native]
  '{unit}: {n} listing-months from {a} to {b}; {s} sold and {w} taken down without selling.':
    '{unit}: {n} განცხადება-თვე, {a} — {b}; გაიყიდა {s}, გაუყიდავად მოიხსნა {w}.', // [native]
  'Month on the lot': 'თვე ლოტზე', // [native]
  'Chance it sells that month': 'ამ თვეში გაყიდვის შანსი', // [native]
  'Chance it is taken down': 'მოხსნის შანსი', // [native]
  'Sold by then': 'ამ დრომდე გაყიდულია', // [native]
  'Never sells: {p}. Months to sell, for the cars that sell: {m}.':
    'ვერასდროს გაიყიდება: {p}. გაყიდვის ვადა იმ მანქანებისთვის, რომლებიც იყიდება: {m}.', // [native]
  'What asking more costs: from {n} cars relisted at a different price, the log-odds of selling move by {b} per unit of log price (standard error {se}). Cutting the asking price by 10% moves the chance of selling from {a} to {c}. Not used in the bid.':
    'რა ჯდება მეტის მოთხოვნა: {n} მანქანიდან, რომლებიც სხვა ფასით ხელახლა გამოიტანეს, გაყიდვის შანსის ლოგ-თანაფარდობის ცვლილება ფასის ლოგარითმის ერთეულზე არის {b} (სტანდარტული შეცდომა {se}). მოთხოვნილი ფასის 10 პროცენტით შემცირება გაყიდვის შანსს ცვლის: {a} → {c}. მაქსიმალურ ფასში აუქციონზე არ გამოიყენება.', // [native]
  'No bid could be formed: there is no statistical resale for this car.':
    'მაქსიმალური ფასი აუქციონზე ვერ გამოითვლება: ამ მანქანისთვის სტატისტიკური გადაყიდვის ფასი არ არის.', // [native]
  'not entered': 'არ არის შეყვანილი', // [native]
  'Your profit is {m} of the resale; the safety cushion is {k} of the gap between the resale and its low end ({lo}).':
    'თქვენი მოგება გადაყიდვის ფასის {m} არის; უსაფრთხოების მარაგი — სხვაობის {k} გადაყიდვის ფასსა და მის ქვედა ზღვარს ({lo}) შორის.', // [native]
  'Before repairs (the contingency already off): {v}.': 'შეკეთებამდე (რეზერვი უკვე გამოკლებულია): {v}.', // [native]
  'No profit figure: the statistical resale or auction price is missing.':
    'მოგების ციფრი არ არის: აკლია სტატისტიკური გადაყიდვის ან აუქციონის ფასი.', // [native]
  'Typical profit {v}; 8 in 10: {lo} … {hi}; from {n} simulated sales.':
    'ტიპური მოგება {v}; 10-დან 8: {lo} … {hi}; იმიტირებული გაყიდვების რაოდენობა: {n}.', // [native]
  'On the price formula’s own acceptance tests ({date}): typical error {g} on {cells} model and generation cells, {r} inside the range, {b} big misses; per car {c} typical error on {cars} cars.':
    'ფასის ფორმულის საკუთარ მიღების ტესტებზე ({date}): ტიპური ცდომილება {g} მოდელისა და თაობის უჯრედებზე (სულ {cells}), დიაპაზონში {r}, დიდი აცდენები {b}; თითო მანქანაზე ტიპური ცდომილება {c} (მანქანები: {cars}).', // [native]

  // ---- the full report in statistical mode (features/report/StatPrice.tsx, ExecSummary)
  'Statistical mode: every price figure in this part comes from statistical methods, with no machine learning. Each one shows the method that made it and its working.':
    'სტატისტიკური რეჟიმი: ამ ნაწილის ფასის ყველა ციფრი სტატისტიკური მეთოდებით არის მიღებული, მანქანური სწავლების გარეშე. თითოეულს ახლავს მეთოდი, რომლითაც მიიღეს, და მისი გამოთვლა.', // [native]
  'This report was made before statistical figures were kept with it. Run it again to see them.':
    'ეს ანგარიში შედგა მანამდე, სანამ მასთან სტატისტიკური ციფრები შეინახებოდა. მათ სანახავად ანგარიში თავიდან გაუშვით.', // [native]
  'No statistical figure for this part.': 'ამ ნაწილისთვის სტატისტიკური ციფრი არ არის.', // [native]
  'Statistical mode: the price figures in this summary come from statistical methods only.':
    'სტატისტიკური რეჟიმი: ამ შეჯამების ფასის ციფრები მხოლოდ სტატისტიკური მეთოდებით არის მიღებული.', // [native]
  // the server's fixed reasons (backend reports/report-runner.ts statOf ... statDeal), shown through t()
  'No statistical figures for this car.': 'ამ მანქანისთვის სტატისტიკური ციფრები არ არის.', // [native]
  'No statistical bid limit for this car.': 'ამ მანქანისთვის სტატისტიკური შეთავაზების ზღვარი არ არის.', // [native]
  'No statistical time-to-sell estimate for this car.': 'ამ მანქანისთვის გაყიდვის ვადის სტატისტიკური შეფასება არ არის.', // [native]
  'No statistical profit figure for this car.': 'ამ მანქანისთვის მოგების სტატისტიკური ციფრი არ არის.', // [native]
  'No statistical resale figure for this car.': 'ამ მანქანისთვის გადაყიდვის სტატისტიკური ფასი არ არის.', // [native]
  'No statistical new figure for this car.': 'ამ მანქანისთვის ახალი მანქანის სტატისტიკური ფასი არ არის.', // [native]
  'No statistical auction figure for this car.': 'ამ მანქანისთვის აუქციონის სტატისტიკური ფასი არ არის.', // [native]
  'This figure is not from a statistical method, so it is not shown in statistical mode.':
    'ეს ციფრი სტატისტიკური მეთოდით არ არის მიღებული, ამიტომ სტატისტიკურ რეჟიმში არ ჩანს.', // [native]

  // ---- the Learn page "How the numbers are calculated" (HowCalculated)
  'Every model and calculation behind the car page, with the formulas and a worked example.':
    'ყველა მეთოდი და გამოთვლა მანქანის გვერდის უკან, ფორმულებითა და ნამუშევარი მაგალითით.', // [native]
  'the guide': 'სახელმძღვანელო', // [native]
  'On this page': 'ამ გვერდზე', // [native]
  'Sources': 'წყაროები', // [native]
  'The Georgian on this page is a draft that a native speaker has not yet checked.':
    'ამ გვერდის ქართული ტექსტი სამუშაო ვერსიაა, რომელიც მშობლიურმა ენის მატარებელმა ჯერ არ შეამოწმა.', // [native]
  'Arithmetic': 'არითმეტიკა', // [native]
  '{unit}, {year}, {km} km, as of {date}. Fit: b1 {b1} per 10,000 km, b2 {b2} per model year, yearly trend {dep}, sigma {sigma}.':
    '{unit}, {year}, {km} კმ, მდგომარეობა: {date}. მორგება: b1 {b1} ყოველ 10,000 კმ-ზე, b2 {b2} გამოშვების ყოველ წელზე, წლიური ტრენდი {dep}, სიგმა {sigma}.', // [native]
  'Published: s1 {s1} → s2 {s2} → s3 {s3}, range {lo} … {hi}.': 'გამოქვეყნებული: s1 {s1} → s2 {s2} → s3 {s3}, დიაპაზონი {lo} … {hi}.', // [native]
  'Cells: typical error': 'უჯრედები: ტიპური ცდომილება', // [native]
  'Cells: inside the range': 'უჯრედები: დიაპაზონში', // [native]
  'Cells: big misses': 'უჯრედები: დიდი აცდენები', // [native]
  'Per car: typical error': 'თითო მანქანაზე: ტიპური ცდომილება', // [native]
  'Per car: overall error': 'თითო მანქანაზე: საერთო ცდომილება', // [native]
  'The price formula’s acceptance tests, {date}: {cells} model and generation cells and {cars} single cars, six dates from {a} to {b}.':
    'ფასის ფორმულის მიღების ტესტები, {date}: მოდელისა და თაობის უჯრედები (სულ {cells}) და ცალკეული მანქანები (სულ {cars}), ექვსი თარიღი, {a} — {b}.', // [native]
  'the reference': 'საორიენტაციო', // [native]
  'Targets: at most 5% typical error, at least 75% inside the range and at most 8% big misses on the cells; at most 12% typical error per car. Lower error is better.':
    'მიზნები: უჯრედებზე მაქსიმუმ 5% ტიპური ცდომილება, მინიმუმ 75% დიაპაზონში და მაქსიმუმ 8% დიდი აცდენა; თითო მანქანაზე მაქსიმუმ 12% ტიპური ცდომილება. ნაკლები ცდომილება სჯობს.', // [native]
  'Simple rule': 'მარტივი წესი', // [native]
  'AI (training computer)': 'AI (ჩვენი სავარჯიშო კომპიუტერი)', // [native]
  'Someone else’s estimate': 'სხვისი შეფასება', // [native]
  'This app’s own test results could not be read just now.': 'აპლიკაციის საკუთარი შემოწმების შედეგები ახლა ვერ წავიკითხეთ.', // [native]
  'Overall error per car': 'საერთო ცდომილება თითო მანქანაზე', // [native]
  '{what}: this app’s backtest, run {date}{p}.': '{what}: აპლიკაციის შემოწმება წარსულზე, გაშვების თარიღი {date}{p}.', // [native]
};
