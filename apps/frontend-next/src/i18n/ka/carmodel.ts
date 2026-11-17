/**
 * Georgian for the Car page in model mode and time to sell.
 * Owner: WP4 (stage B). Created empty by WP1 so the merge in ../index.ts compiles from day one.
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 * Mark every draft a native speaker must confirm with a trailing  // [native]  comment.
 *
 * Terms follow spec 8.3 / 8.4 and the registry: method = მეთოდი (never მოდელი for a
 * forecaster), price formula = ფასის ფორმულა, time to sell = გაყიდვის ვადა, body type =
 * ძარის ტიპი, never sell = ვერასდროს გაიყიდება, maximum bid = მაქსიმალური ფასი აუქციონზე,
 * buying pressure = ყიდვის წნეხი (registry; legacy 'Buying pressure' is still შესყიდვის
 * წნეხი in lib/ka.ts, WP11 to reconcile). No case suffix is ever glued after a {placeholder}
 * (spec 9.2): counts are written "..., სულ: {n}" and names "მოდელი: {car}".
 * Reused from other dictionaries (not repeated here): 'Time to sell', 'Worth in {n} months',
 * 'Buying pressure', 'Sold', 'Taken down', 'usual ask', 'no baseline', 'about {n} months',
 * 'pulled from sale without selling', 'no forecast for this car', 'It is still not an
 * experiment...', the two ChainPanel paragraphs, and the shared sheet / failure words.
 */
export const CARMODEL: Record<string, string> = {
  // ---- ModelAnswer (spec 4.4)
  'Estimate by model': 'შეფასება მოდელით', // [native]
  'Estimating by model is not available in this app.': 'მოდელით შეფასება ამ აპლიკაციაში ხელმისაწვდომი არ არის.', // [native]
  'Car model': 'მანქანის მოდელი', // [native]
  '{n} past sales of this model in our records': 'ამ მოდელის წარსული გაყიდვები ჩვენს ჩანაწერებში: {n}', // [native]
  'Type any part of the make, the model or the years.': 'აკრიფეთ მარკის, მოდელის ან წლების ნებისმიერი ნაწილი.', // [native]
  'A car model and its generation, with the years it was made. The number of past sales says how much the answer rests on.':
    'მანქანის მოდელი და მისი თაობა, გამოშვების წლებით. წარსული გაყიდვების რაოდენობა გვიჩვენებს, რამდენ მონაცემს ეყრდნობა პასუხი.', // [native]
  'Year': 'წელი',
  'Model year, {a} to {b}': 'გამოშვების წელი, {a} - {b}', // [native]
  'Mileage, km': 'გარბენი, კმ',
  'As on the odometer, in kilometres': 'როგორც ოდომეტრზეა, კილომეტრებში', // [native]
  'the list of car models': 'მანქანის მოდელების სია',
  'Body type: {seg} (from our records)': 'ძარის ტიპი: {seg} (ჩვენი ჩანაწერებიდან)', // [native]
  'We do not have a body type for this model.': 'ამ მოდელისთვის ძარის ტიპი არ გვაქვს.', // [native]
  'Working out the price': 'ფასს ვითვლით', // [native]
  'No car models are priced in this data.': 'ამ მონაცემებში ფასი არცერთ მოდელს არ აქვს.', // [native]
  'the price for this car': 'ამ მანქანის ფასი',
  'No price for this car': 'ამ მანქანაზე ფასი არ არის',
  'The price formula could not form a price for this car.': 'ფასის ფორმულამ ამ მანქანისთვის ფასი ვერ გამოთვალა.', // [native]
  'From {n} past sales of this model.': 'ამ მოდელის წარსული გაყიდვებიდან, სულ: {n}.', // [native]
  'Model: {car}.': 'მოდელი: {car}.',
  'For a bid, paste the lot’s VIN: the bid needs the car’s own damage, title and auction date.':
    'მაქსიმალური ფასისთვის აუქციონზე ჩასვით ლოტის VIN: ამას სჭირდება კონკრეტული მანქანის დაზიანება, საბუთის ტიპი და აუქციონის თარიღი.', // [native]
  'Half of cars like this: {lo} - {hi}': 'ასეთი მანქანების ნახევარი: {lo} - {hi}', // [native]
  'Paste a VIN instead': 'ჩასვით VIN', // [native]
  'How the price formula built it': 'როგორ ააგო ფასის ფორმულამ', // [native]
  'Every step, and why it moved the price': 'ყოველი ნაბიჯი და რატომ შეცვალა მან ფასი', // [native]
  'Could not be loaded: open for details': 'ვერ ჩაიტვირთა: დეტალებისთვის გახსენით', // [native]
  'Asking more vs waiting': 'მეტის მოთხოვნა თუ ლოდინი',
  'What a higher asking price costs in waiting': 'რა ღირს უფრო მაღალი ფასი ლოდინში', // [native]
  '{r} normal': 'ჩვეულთან: {r}', // [native]
  'Where this body type is heading: {seg}': 'საით მიდის ძარის ტიპი: {seg}', // [native]
  'Sales of the whole body type, next 4 months': 'მთელი ძარის ტიპის გაყიდვები, მომდევნო 4 თვე', // [native]
  '{n} in 100 never sell': '100-დან {n} ვერასდროს იყიდება', // [native]
  '{n} months': '{n} თვე',

  // ---- RESALE_6M (number sheet) and the price formula trail
  'What a car like this should sell for in {n} months - made by the price formula - {level}':
    'რა ფასად უნდა გაიყიდოს ასეთი მანქანა {n} თვეში - მეთოდი: ფასის ფორმულა - {level}', // [native]
  'What a car like this ({year}, {km}) should sell for around {date}. Model: {car}.':
    'რა ფასად უნდა გაიყიდოს ასეთი მანქანა ({year}, {km}) დაახლოებით ამ თარიღისთვის: {date}. მოდელი: {car}.', // [native]
  'Without a VIN there is no auction date, so this looks a fixed 6 months ahead. With a VIN, the price is taken at the car’s own expected sale date: that is the figure the bid uses.':
    'VIN-ის გარეშე აუქციონის თარიღი არ ვიცით, ამიტომ ეს ფიქსირებულად 6 თვით წინ იყურება. VIN-ით ფასი აიღება მანქანის საკუთარი გაყიდვის მოსალოდნელი თარიღისთვის: სწორედ ამ ციფრს იყენებს მაქსიმალური ფასი აუქციონზე.', // [native]
  'Half of cars like this should sell between {lo} and {hi}.': 'ასეთი მანქანების ნახევრის სავარაუდო ფასი: {lo} - {hi}.', // [native]
  'This is the middle half, not 8 in 10: the price formula publishes only this range.':
    'ეს შუა ნახევარია და არა 10-დან 8: ფასის ფორმულა მხოლოდ ამ დიაპაზონს აქვეყნებს.', // [native]
  'Tested on {n} model-and-date checks: typically off by {miss} on the model’s middle sale price.':
    'შემოწმებულია მოდელისა და თარიღის წყვილებზე (სულ: {n}): მოდელის შუა გაყიდვის ფასზე ტიპური აცდენა: {miss}.', // [native]
  'The test checks the middle price of a model a few months later, not single cars, so one car can land further away.':
    'ტესტი ამოწმებს მოდელის შუა ფასს რამდენიმე თვის შემდეგ და არა ცალკეულ მანქანებს, ამიტომ ერთი მანქანა შეიძლება უფრო შორს აღმოჩნდეს.', // [native]
  'Our sales of this model: the formula is fitted on {n} past sales.':
    'ამ მოდელის ჩვენი გაყიდვები: ფორმულა მორგებულია წარსულ გაყიდვებზე, სულ: {n}.', // [native]
  'Prices for this model move {rate} a year.': 'ამ მოდელის ფასები წელიწადში იცვლება: {rate}.', // [native]
  'Sales data up to {date}.': 'გაყიდვების მონაცემები, ბოლო თარიღი: {date}.', // [native]
  'Cars like this sold for': 'ასეთი მანქანები გაიყიდა', // [native]
  'The middle of {n} sales in the last 6 months, each moved to a typical car ({km}, model year {yr}).':
    'ბოლო 6 თვის გაყიდვების შუა მნიშვნელობა (სულ: {n}), თითოეული გადატანილი ტიპურ მანქანაზე ({km}, გამოშვების წელი {yr}).', // [native]
  'Mileage and year of this car': 'ამ მანქანის გარბენი და წელი', // [native]
  'Price change over the next 6 months': 'ფასის ცვლილება მომდევნო 6 თვეში', // [native]
  'Events in force': 'მოქმედი მოვლენები', // [native]
  'no change: a warning only': 'ცვლილება არ არის: მხოლოდ გაფრთხილება', // [native]
  'no change to the middle: the range is wider': 'შუა არ იცვლება: დიაპაზონი ფართოვდება', // [native]
  'We start from what cars like this actually sold for, then apply {n} adjustments in turn. Each line says what it changed and why, so you can disagree with any single step.':
    'ვიწყებთ იმით, რა ფასად გაიყიდა რეალურად ასეთი მანქანები, შემდეგ კი თანმიმდევრულად ვიყენებთ შესწორებებს (სულ: {n}). ყოველი სტრიქონი ამბობს, რა შეცვალა და რატომ, ასე რომ, ნებისმიერ ნაბიჯს შეგიძლიათ არ დაეთანხმოთ.', // [native]
  'the price formula’s working': 'ფასის ფორმულის გამოთვლა', // [native]
  'Not available for this car.': 'ამ მანქანისთვის ხელმისაწვდომი არ არის.',

  // ---- the price formula's flags (numbers.ts FLAG_TEXT)
  'A new rule or a shock in force applies to this car. Its effect is not in the price yet; the range is widened instead.':
    'ამ მანქანაზე მოქმედებს ახალი წესი ან შოკი. მისი ეფექტი ფასში ჯერ არ არის; ამის ნაცვლად დიაპაზონი ფართოვდება.', // [native]
  'A new rule has been announced that may apply to this car. Its effect is not in the price yet.':
    'გამოცხადებულია ახალი წესი, რომელიც შეიძლება ამ მანქანას შეეხოს. მისი ეფექტი ფასში ჯერ არ არის.', // [native]
  'The company has been buying this model much faster than usual. More of them will reach the market in about five months.':
    'კომპანია ამ მოდელს ჩვეულზე ბევრად სწრაფად ყიდულობს. დაახლოებით ხუთ თვეში ბაზარზე მეტი ასეთი მანქანა გამოჩნდება.', // [native]
  'There are too few past purchases of this model to say whether buying is unusual.':
    'ამ მოდელის წარსული შესყიდვები ძალიან ცოტაა იმის სათქმელად, უჩვეულოა თუ არა ახლანდელი ყიდვა.', // [native]
  'This car is outside the mileage or years most of the sales behind the price had, so the price is stretched beyond them.':
    'ეს მანქანა იმ გარბენისა და წლების მიღმაა, რაც ფასის საფუძვლად აღებული გაყიდვების უმეტესობას ჰქონდა, ამიტომ ფასი მათ მიღმაა გაგრძელებული.', // [native]
  'This generation is new, so few of its cars have been resold yet.': 'ეს თაობა ახალია, ამიტომ მისი მანქანები ჯერ ცოტაა გადაყიდული.', // [native]
  'The market may have changed recently; past sales may not describe it well.':
    'ბაზარი შესაძლოა ცოტა ხნის წინ შეიცვალა; წარსული გაყიდვები შეიძლება მას კარგად აღარ აღწერდეს.', // [native]

  // ---- TIME_TO_SELL, NEVER_SELLS and the time-to-sell sheet (spec 4.7)
  // The row and the sheet show the AVERAGE among cars that sell, as the VIN page does (integrator).
  'On average {m} for the cars that sell (about {days} days) - made by the time-to-sell method - {level}':
    'გაყიდული მანქანების საშუალო ვადა: {m} (დაახლოებით {days} დღე) - მეთოდი: გაყიდვის ვადა - {level}', // [native]
  'On average {m} once it is on the lot, counting only the cars that do sell. Half of all cars like this sell within {med}; {never} in 100 never sell.':
    'მოედანზე გამოტანის შემდეგ საშუალოდ: {m}, მხოლოდ გაყიდული მანქანების მიხედვით. ასეთი მანქანების ნახევარი იყიდება ვადაში: {med}; 100-დან {never} ვერასდროს იყიდება.', // [native]
  'The average is longer than the half-way point because a few cars take many months to sell and pull the average up.':
    'საშუალო ნახევრის ზღვარზე გრძელია, რადგან რამდენიმე მანქანა ბევრ თვეს ელოდება გაყიდვას და საშუალოს ზრდის.', // [native]
  'average for the cars that sell; {n} in 100 never sell': 'გაყიდული მანქანების საშუალო; 100-დან {n} ვერასდროს იყიდება', // [native]
  'Half of cars like this sell within {m} (about {days} days) - made by the time-to-sell method - {level}':
    'ასეთი მანქანების ნახევარი იყიდება ვადაში: {m} (დაახლოებით {days} დღე) - მეთოდი: გაყიდვის ვადა - {level}', // [native]
  'How long cars like this take to sell: not available for this model.':
    'რამდენ ხანში იყიდება ასეთი მანქანა: ამ მოდელისთვის ხელმისაწვდომი არ არის.', // [native]
  'Half of cars like this sell within {m}. {never} in 100 never sell.':
    'ასეთი მანქანების ნახევარი იყიდება ვადაში: {m}. 100-დან {never} ვერასდროს იყიდება.', // [native]
  'Cars like this take {m} to sell.': 'ასეთი მანქანის გაყიდვის ვადა: {m}.', // [native]
  'We cannot say how long cars like this take to sell.': 'ვერ ვიტყვით, რამდენ ხანში იყიდება ასეთი მანქანები.', // [native]
  'Counted from the day the car is put up for sale in Rustavi, not from the auction.':
    'ითვლება იმ დღიდან, როცა მანქანა რუსთავში გასაყიდად გამოიტანება, და არა აუქციონიდან.', // [native]
  'Based on {n} listings of this model.': 'ეყრდნობა ამ მოდელის განცხადებებს, სულ: {n}.', // [native]
  'Counting only the cars that do sell, the average is {m}.': 'მხოლოდ გაყიდულ მანქანებს თუ დავთვლით, საშუალო ვადაა: {m}.', // [native]
  'Cars still for sale count as “not sold yet”, not as failures.':
    'გასაყიდად დარჩენილი მანქანები ჯერ გაუყიდავად ითვლება და არა წარუმატებლად.', // [native]
  'Company listings in Rustavi over the last 24 months: each car from the day it was listed to the day it sold or was taken down.':
    'კომპანიის განცხადებები რუსთავში, ბოლო 24 თვე: ყოველი მანქანა განთავსების დღიდან გაყიდვის ან მოხსნის დღემდე.', // [native]
  'Only {n} listings of this model stand behind this curve, so it is rough and flat.':
    'ამ მრუდს ამ მოდელის ცოტა განცხადება უდგას (სულ: {n}), ამიტომ ის მიახლოებითი და ბრტყელია.', // [native]
  'The full curve is not loaded: this figure came with the answer and may be the average among cars that sold, not the half-way point.':
    'სრული მრუდი არ ჩაიტვირთა: ეს ციფრი პასუხთან ერთად მოვიდა და შეიძლება იყოს გაყიდული მანქანების საშუალო და არა ნახევრის ზღვარი.', // [native]
  'Never sell': 'ვერასდროს გაიყიდება',
  '{n} in 100 cars like this are not sold within {m} months - made by the time-to-sell method':
    '100-დან {n} ასეთი მანქანა არ იყიდება {m} თვეში - მეთოდი: გაყიდვის ვადა', // [native]
  'How many cars like this never sell: not available for this model.':
    'რამდენი ასეთი მანქანა ვერასდროს იყიდება: ამ მოდელისთვის ხელმისაწვდომი არ არის.', // [native]
  'Out of 100 cars like this put up for sale today, about {n} are not sold within {m} months: they are taken down or still waiting.':
    'დღეს გასაყიდად გამოტანილი 100 ასეთი მანქანიდან დაახლოებით {n} არ იყიდება {m} თვეში: იხსნება ან ისევ ელოდება.', // [native]
  'We cannot say how many cars like this never sell.': 'ვერ ვიტყვით, რამდენი ასეთი მანქანა ვერასდროს იყიდება.', // [native]
  'A typical time to sell hides these cars completely, so they are counted on their own.':
    'გაყიდვის ტიპური ვადა ამ მანქანებს სრულად მალავს, ამიტომ ისინი ცალკე ითვლება.', // [native]
  'What becomes of 100 cars like this': 'რა ემართება 100 ასეთ მანქანას', // [native]
  'Of 100 cars like this put up for sale today, after {m} months about {sold} have sold, {down} were taken down and {still} are still for sale.':
    'დღეს გასაყიდად გამოტანილი 100 ასეთი მანქანიდან {m} თვის შემდეგ დაახლოებით {sold} გაყიდულია, {down} მოხსნილია და {still} ისევ იყიდება.', // [native]
  'Month': 'თვე',
  'Still for sale': 'ისევ იყიდება', // [native]
  'found a buyer by this month': 'ამ თვემდე იპოვა მყიდველი', // [native]
  'no buyer yet: counted as not sold yet, not as a failure': 'მყიდველი ჯერ არ არის: ითვლება ჯერ გაუყიდავად და არა წარუმატებლად', // [native]
  'half sold: {n} months': 'ნახევარი გაიყიდა: {n} თვე', // [native]
  'months since it was put up for sale': 'თვეები გასაყიდად გამოტანიდან', // [native]
  'sold {n}': 'გაიყიდა {n}',
  'taken down {n}': 'მოიხსნა {n}',
  'still for sale {n}': 'ისევ იყიდება {n}', // [native]
  'how long cars like this take to sell': 'რამდენ ხანში იყიდება ასეთი მანქანები', // [native]
  'The month-by-month curve is not available in this app.': 'თვეების მიხედვით მრუდი ამ აპლიკაციაში ხელმისაწვდომი არ არის.', // [native]
  'We have no listings of this model to draw the curve from.': 'ამ მოდელის განცხადებები არ გვაქვს, რომ მრუდი ავაგოთ.', // [native]
  'This model on the lot': 'ეს მოდელი მოედანზე', // [native]
  'This model, cars that sold': 'ეს მოდელი, გაყიდული მანქანები', // [native]
  'Not enough sales yet - {n} of the 30 we need': 'გაყიდვები ჯერ საკმარისი არ არის: {n} / 30', // [native]
  'Every car on the market, cars that sold': 'ბაზრის ყველა მანქანა, გაყიდულები', // [native]
  'Taken down without selling': 'მოიხსნა გაყიდვის გარეშე',
  'Of those still for sale at 3 months, share that still sell': '3 თვის შემდეგაც გასაყიდად დარჩენილთაგან, რა წილი მაინც იყიდება', // [native]
  'Typical discount off the asking price': 'ტიპური ფასდაკლება მოთხოვნილ ფასზე', // [native]
  'The middle time on the lot of recent listings that sold: measured, not forecast. It is shorter than the time to sell above, which also counts the cars that are taken down or still waiting. Asking more does not raise the final price: it only makes the wait longer.':
    'ბოლო გაყიდული განცხადებების შუა ვადა მოედანზე: გაზომილია და არა პროგნოზირებული. ის ზემოთ მოცემულ გაყიდვის ვადაზე მოკლეა, რადგან გაყიდვის ვადა მოხსნილ და ჯერ კიდევ გასაყიდ მანქანებსაც ითვლის. მეტის მოთხოვნა საბოლოო ფასს არ ზრდის, მხოლოდ ლოდინს ახანგრძლივებს.', // [native]

  // ---- asking more vs waiting (PriceTimeSheetBody, PriceTimeCurve)
  'Cutting the ask by 10% lifts the chance of selling within 3 months from {a} in 100 to {b} in 100.':
    'მოთხოვნილი ფასის 10%-ით შემცირებისას 3 თვეში გაყიდვის შანსი იზრდება: იყო 100-დან {a}, ხდება 100-დან {b}.', // [native]
  'Months to sell at each asking price': 'გაყიდვის ვადა თვეებში, ყოველი მოთხოვნილი ფასისთვის', // [native]
  'Months to sell at each asking price.': 'გაყიდვის ვადა თვეებში, ყოველი მოთხოვნილი ფასისთვის.', // [native]
  'At the usual ask of {ask} half of these cars sell within {a} months; asking {more} more stretches that to {b} months.':
    'ჩვეულებრივი მოთხოვნილი ფასით ({ask}) ამ მანქანების ნახევარი {a} თვეში იყიდება; ფასის მომატება ({more}) ამ ვადას {b} თვემდე ზრდის.', // [native]
  'Asking price': 'მოთხოვნილი ფასი',
  'Half sell within': 'ნახევარი იყიდება ვადაში', // [native]
  'Sold within 3 months': 'გაიყიდა 3 თვეში',
  'what you ask (months to sell, up the side)': 'მოთხოვნილი ფასი (გვერდით: გაყიდვის ვადა თვეებში)', // [native]
  'Measured on {n} cars that were put up for sale again at a different price: the same car at two prices, so only the price moved.':
    'გაზომილია მანქანებზე, რომლებიც სხვა ფასით ხელახლა გამოიტანეს გასაყიდად (სულ: {n}): ერთი და იგივე მანქანა ორ ფასად, ამიტომ მხოლოდ ფასი შეიცვალა.', // [native]
  'Why this is not simply "dearer cars sell slower"': 'რატომ არ არის ეს უბრალოდ „ძვირი მანქანები ნელა იყიდება“', // [native]
  'Comparing dear cars with cheap ones would measure the cars, not the price. A car listed above its model’s usual price is usually a better car, and the buyer can see that. Done that way the numbers come out backwards, saying that asking more sells faster.':
    'ძვირი და იაფი მანქანების შედარება მანქანებს გაზომავდა და არა ფასს. მოდელის ჩვეულ ფასზე მაღლა განთავსებული მანქანა ჩვეულებრივ უკეთესია და მყიდველი ამას ხედავს. ასე რომ გვექნა, ციფრები უკუღმა გამოვიდოდა: თითქოს მეტის მოთხოვნა უფრო სწრაფად ყიდის.', // [native]
  'how asking more changes the wait': 'როგორ ცვლის ლოდინს მეტის მოთხოვნა', // [native]

  // ---- BUYING_PRESSURE and PressureSheetBody
  'high': 'მაღალი',
  'nothing unusual': 'უჩვეულო არაფერია',
  'The company is buying this model at {r} its normal rate. {high} or more counts as high.':
    'ამ მოდელის ყიდვის ტემპი ჩვეულთან შედარებით: {r}. მაღლად ითვლება {high} და მეტი.', // [native]
  'The company bought {n} of this model in the last 6 months. A normal 6 months would be about {norm}.':
    'კომპანიამ ბოლო 6 თვეში ამ მოდელიდან იყიდა: {n}. ჩვეულებრივ 6 თვეში იქნებოდა დაახლოებით: {norm}.', // [native]
  'Cars bought now reach the market about five months later, so this is the earliest warning of a glut.':
    'ახლა ნაყიდი მანქანები ბაზარზე დაახლოებით ხუთი თვის შემდეგ ჩნდება, ამიტომ ეს სიჭარბის ყველაზე ადრეული ნიშანია.', // [native]
  'Cars bought now reach the market about five months later, so this is the earliest warning of a glut. It does not move the price yet.':
    'ახლა ნაყიდი მანქანები ბაზარზე დაახლოებით ხუთი თვის შემდეგ ჩნდება, ამიტომ ეს სიჭარბის ყველაზე ადრეული ნიშანია. ფასს ჯერ არ ცვლის.', // [native]
  '{high} or more of the normal rate counts as high. Below that it is nothing unusual.':
    'ჩვეული ტემპის {high} და მეტი მაღლად ითვლება. მასზე ნაკლები უჩვეულო არაფერია.', // [native]
  'It does not change the price: there are too few past gluts to measure by how much one moves it.':
    'ფასს არ ცვლის: წარსულში სიჭარბის შემთხვევები ძალიან ცოტაა იმის გასაზომად, რამდენით ამოძრავებს ის ფასს.', // [native]
  'The company’s own auction purchases bound for Georgia.': 'კომპანიის საკუთარი შესყიდვები აუქციონებზე, საქართველოსკენ მიმავალი.', // [native]
  'buying pressure': 'ყიდვის წნეხი',
  'its normal buying rate': 'ჩვეული ყიდვის ტემპისა', // [native]
  'Bought in the last 6 months': 'ნაყიდია ბოლო 6 თვეში', // [native]
  'A normal 6 months would be': 'ჩვეულებრივ 6 თვეში იქნებოდა', // [native]
  'High from': 'მაღალი ითვლება', // [native]
};
