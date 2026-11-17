/**
 * Georgian for Learn (#/learn and every #/learn/<sub>; features/learn/**, features/ai/**).
 * Owner: WP9 (stage B), WP11 (stage D). Created empty by WP1 so the merge in ../index.ts
 * compiles from day one.
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 * Every line marked [native] is a draft a native Georgian speaker must confirm before release
 * (decision D3); WP11 lists them in docs/ka-terms-review.md. Terms follow spec 8.3 / 8.4:
 * a forecaster is a მეთოდი (never მოდელი, which is a car model), typical miss = ტიპური
 * აცდენა, overall error = საერთო ცდომილება, 8 in 10 = 10-დან 8, could not be told apart =
 * ვერ განვასხვავეთ, our training computer = ჩვენი სავარჯიშო კომპიუტერი.
 * No case suffix is glued after a {placeholder} (spec 9.2): "მეთოდი: {name}" constructions.
 * Screen names (How we test, Track record, ...) are registry text, not keys here.
 */
export const LEARN: Record<string, string> = {
  // Added by WP1 in stage A: ModelGuide's <Loading what="the model list"> had no entry (the
  // checker now reads what= props). The list is of forecasting methods, hence მეთოდების.
  'the model list': 'მეთოდების სია',

  // ---- shared by the Learn pages (common.tsx, LearnPage.tsx)
  'This page does not exist': 'ეს გვერდი არ არსებობს', // [native]
  'The link may be old. Everything about how the app works starts from the Learn page.':
    'ბმული შეიძლება ძველი იყოს. ყველაფერი, რაც აპლიკაციის მუშაობას ეხება, „ახსნის“ გვერდიდან იწყება.', // [native]
  'Open the Track record': 'შედეგების ისტორიის გახსნა', // [native]

  // ---- hub (LearnHub.tsx)
  'How does this work?': 'როგორ მუშაობს ეს?', // [native]
  'How the numbers in this app are made, in plain words. Every page here can be printed or shared as a link.':
    'როგორ იქმნება ამ აპლიკაციის ციფრები, მარტივი სიტყვებით. აქ ყველა გვერდის დაბეჭდვა ან ბმულით გაზიარება შეიძლება.', // [native]
  'Start here: what each screen answers': 'დაიწყეთ აქედან: რას პასუხობს თითოეული ეკრანი', // [native]
  'Six steps in large type, for showing the app to others.':
    'ექვსი ნაბიჯი დიდი შრიფტით, აპლიკაციის სხვებისთვის საჩვენებლად.', // [native]
  'Methods, by the question they answer': 'მეთოდები, იმ კითხვის მიხედვით, რომელსაც პასუხობენ', // [native]
  'The list of methods could not be loaded.': 'მეთოდების სიის ჩატვირთვა ვერ მოხერხდა.', // [native]
  'Questions': 'კითხვები', // [native]
  'All methods': 'ყველა მეთოდი', // [native]
  'More about how we work': 'მეტი იმაზე, როგორ ვმუშაობთ', // [native]
  'The AI result could not be loaded just now.': 'AI-ის შედეგის ჩატვირთვა ახლა ვერ მოხერხდა.', // [native]
  'Loading the AI result…': 'AI-ის შედეგი იტვირთება…', // [native]
  'We hide what happened, let a method forecast, then compare.':
    'ვმალავთ, რაც მოხდა, მეთოდს ვაპროგნოზებინებთ და შემდეგ ვადარებთ.', // [native]
  'How the sales forecasts did on past months.': 'როგორ გაამართლა გაყიდვების პროგნოზებმა წარსულ თვეებზე.', // [native]
  'Each source, what it holds and how recent it is.': 'თითოეული წყარო: რას შეიცავს და რამდენად ახალია.', // [native]
  'Look up a word': 'სიტყვის მოძებნა', // [native]
  'In English or Georgian, or by the technical name, for example CRPS or MAPE.':
    'ინგლისურად ან ქართულად, ან ტექნიკური სახელით, მაგალითად CRPS ან MAPE.', // [native]
  'No word matches. Try fewer letters, or the English name.':
    'შესაბამისი სიტყვა ვერ მოიძებნა. სცადეთ ნაკლები ასო ან ინგლისური სახელი.', // [native]
  'See all {n} matches': 'ყველა შედეგის ნახვა ({n})', // [native]
  'Every word, in one list': 'ყველა სიტყვა ერთ სიაში', // [native]

  // ---- methods library (MethodsLibrary.tsx, families.ts)
  'Methods: {question}': 'მეთოდები. კითხვა: {question}', // [native]
  'Every method behind the numbers. Tap one to see what it does, how it scored when tested, and when not to trust it.':
    'ყველა მეთოდი, რომელიც ციფრებს ქმნის. შეეხეთ რომელიმეს, რომ ნახოთ, რას აკეთებს, როგორ შეფასდა შემოწმებისას და როდის არ უნდა ენდოთ.', // [native]
  'the list of methods': 'მეთოდების სია', // [native]
  'Loading the list of methods': 'მეთოდების სია იტვირთება', // [native]
  'There is no such group of methods. Showing them all.':
    'მეთოდების ასეთი ჯგუფი არ არსებობს. ნაჩვენებია ყველა.', // [native]
  'Kind of method': 'მეთოდის სახე', // [native]
  'Show only one kind, for example neural networks.':
    'აჩვენეთ მხოლოდ ერთი სახე, მაგალითად ნეირონული ქსელები.', // [native]
  'All kinds': 'ყველა სახე', // [native]
  'No method of this kind answers this question.': 'ამ სახის არცერთი მეთოდი ამ კითხვას არ პასუხობს.', // [native]
  'What the kinds of method mean': 'რას ნიშნავს მეთოდების სახეები', // [native]
  'Open as a page': 'გვერდად გახსნა', // [native]
  'What "{status}" means': 'რას ნიშნავს „{status}“', // [native]
  'It was tested here, and its scores are shown.': 'აქ შემოწმდა და მისი შეფასებები ნაჩვენებია.', // [native]
  'It could not run as itself, and answered with another method instead, so its scores are not its own.':
    'საკუთარი სახით ვერ იმუშავა და მის ნაცვლად სხვა მეთოდმა უპასუხა, ამიტომ შეფასებები მისი არ არის.', // [native]
  'Its software is not installed on this server, so it has no results here.':
    'მისი პროგრამა ამ სერვერზე დაყენებული არ არის, ამიტომ აქ შედეგები არ აქვს.', // [native]
  'It is built but not switched on here.': 'აწყობილია, მაგრამ აქ ჩართული არ არის.', // [native]
  'It is set up, but no test results are stored for it yet.':
    'გამართულია, მაგრამ მისი შემოწმების შედეგები ჯერ შენახული არ არის.', // [native]

  'A rule you could apply with a pencil, such as "next month sells like this month".':
    'წესი, რომლის გამოყენებაც ფანქრითაც შეიძლება, მაგალითად: „მომავალ თვეს ისევე გაიყიდება, როგორც ამ თვეს“.', // [native]
  'They are the bar every other method must beat. A complicated method that cannot beat "repeat last month" is not earning its keep.':
    'ეს ის ზღვარია, რომელიც ყველა სხვა მეთოდმა უნდა გადალახოს. რთული მეთოდი, რომელიც „წინა თვის გამეორებას“ ვერ აჯობებს, თავის ხარჯს არ ამართლებს.', // [native]
  'Blind to everything new: a rule change, a new tax, a glut of cars. They repeat the past until the past stops repeating.':
    'ვერაფერ ახალს ხედავს: წესის ცვლილებას, ახალ გადასახადს, მანქანების სიჭარბეს. წარსულს იმეორებს, სანამ წარსული განმეორებას არ შეწყვეტს.', // [native]
  'A fixed calculation from known parts, such as the bid: resale, minus costs, minus your profit.':
    'ცნობილი ნაწილებით შედგენილი მყარი გამოთვლა, მაგალითად მაქსიმალური ფასი: გადაყიდვის ფასს გამოკლებული ხარჯები და თქვენი მოგება.', // [native]
  'Every step can be read and checked by hand.': 'ყოველი ნაბიჯის წაკითხვა და ხელით შემოწმება შეიძლება.', // [native]
  'It is only as good as the figures it is given.': 'იმდენად კარგია, რამდენადაც კარგია მისთვის მიცემული ციფრები.', // [native]
  'A formula fitted to this market’s own history: a trend, the pattern through the year, and how many cars are on sale.':
    'ამ ბაზრის საკუთარ ისტორიაზე მორგებული ფორმულა: ტენდენცია, წლის განმავლობაში განმეორებადი სურათი და გასაყიდად გამოტანილი მანქანების რაოდენობა.', // [native]
  'Honest about how unsure it is, and every number can be traced to a reason you can argue with.':
    'გულწრფელად ამბობს, რამდენად არ არის დარწმუნებული, და ყოველი ციფრის მიზეზის მიკვლევა შეიძლება, რომელზეც კამათიც შეგიძლიათ.', // [native]
  'It can only follow the shapes the formula allows, so it cannot notice something truly new.':
    'მხოლოდ იმ ფორმებს მიჰყვება, რასაც ფორმულა უშვებს, ამიტომ ნამდვილად ახალს ვერ შენიშნავს.', // [native]
  'Hundreds of small decision trees, each correcting the one before, learning from every car model at once.':
    'ასობით პატარა გადაწყვეტილების ხე, თითოეული წინას ასწორებს და ყველა მანქანის მოდელზე ერთდროულად სწავლობს.', // [native]
  'Finds combinations a formula would miss, and a rare car borrows what was learned from common ones.':
    'პოულობს კომბინაციებს, რომლებსაც ფორმულა გამოტოვებდა, და იშვიათი მანქანა სარგებლობს იმით, რაც გავრცელებულებზე ისწავლა.', // [native]
  'It needs enough data per car, it can learn a pattern that was a coincidence, and it cannot say why in a sentence.':
    'თითო მანქანაზე საკმარისი მონაცემი სჭირდება, შეიძლება შემთხვევითობა კანონზომიერებად ისწავლოს და ერთი წინადადებით ვერ გეტყვით, რატომ.', // [native]
  'Networks built for forecasting, trained on our own history on our training computer.':
    'პროგნოზირებისთვის შექმნილი ქსელები, რომლებიც ჩვენს საკუთარ ისტორიაზე, ჩვენს სავარჯიშო კომპიუტერზე ივარჯიშეს.', // [native]
  'They can follow shapes no formula can, and they improve with more history.':
    'შეუძლიათ ისეთ ფორმებს მიჰყვნენ, რასაც ვერცერთი ფორმულა ახერხებს, და მეტი ისტორიით უმჯობესდებიან.', // [native]
  'Our history is short for them: about 700 car models with roughly 50 months each, so they can end up memorising the past.':
    'ჩვენი ისტორია მათთვის მოკლეა: დაახლოებით 700 მანქანის მოდელი, თითოეულზე დაახლოებით 50 თვე, ამიტომ შეიძლება წარსული უბრალოდ დაიმახსოვრონ.', // [native]
  'Large methods trained by other companies on huge collections of unrelated series, then shown our history without learning from it.':
    'დიდი მეთოდები, რომლებიც სხვა კომპანიებმა სხვა სფეროების უზარმაზარ მონაცემებზე გაწვრთნეს; ჩვენს ისტორიას მხოლოდ ვაჩვენებთ, მასზე არ სწავლობენ.', // [native]
  'Nothing is fitted to our data, so nothing can be overfitted, which helps where a car model has little history.':
    'ჩვენს მონაცემებზე არაფერი ერგება, ამიტომ ზედმეტად მორგების საფრთხე არ არის. ეს ეხმარება იქ, სადაც მანქანის მოდელს მცირე ისტორია აქვს.', // [native]
  'They see only a column of numbers: not the make, not the mileage, not the customs rules.':
    'მხოლოდ ციფრების სვეტს ხედავენ: არც მარკას, არც გარბენს, არც საბაჟო წესებს.', // [native]
  'A language model shown the recent numbers in words, and asked what explains a change.':
    'ენობრივი მოდელი, რომელსაც ბოლო ციფრებს სიტყვებით ვაჩვენებთ და ვეკითხებით, რა ხსნის ცვლილებას.', // [native]
  'It can read a tariff change or an import ban in the event register and say whether it explains what the numbers did.':
    'შეუძლია მოვლენების რეესტრში ტარიფის ცვლილება ან იმპორტის აკრძალვა წაიკითხოს და თქვას, ხსნის თუ არა ის ციფრების ცვლილებას.', // [native]
  'As a forecaster of numbers it is the weakest and the most expensive, and it can give a fluent, wrong explanation.':
    'ციფრების პროგნოზირებაში ყველაზე სუსტი და ყველაზე ძვირია, და შეუძლია გამართული, მაგრამ მცდარი ახსნა მოგცეთ.', // [native]
  'A figure produced by someone else’s service, such as an auction’s own retail estimate.':
    'ციფრი, რომელსაც სხვისი სერვისი ქმნის, მაგალითად აუქციონის საკუთარი საცალო შეფასება.', // [native]
  'It brings in what that service knows and we do not.': 'მოაქვს ის, რაც ამ სერვისმა იცის და ჩვენ არ ვიცით.', // [native]
  'We cannot see how it was made, so we can only test it against what happened.':
    'ვერ ვხედავთ, როგორ შეიქმნა, ამიტომ მხოლოდ მომხდართან შედარებით შეგვიძლია მისი შემოწმება.', // [native]

  // ---- one method as a page (MethodPage.tsx)
  'There is no method with this name. The list of every method is one step back.':
    'ამ სახელით მეთოდი არ არსებობს. ყველა მეთოდის სია ერთი ნაბიჯით უკანაა.', // [native]
  'Print this page': 'ამ გვერდის დაბეჭდვა', // [native]

  // ---- glossary (Glossary.tsx)
  'Every word this app uses, in one sentence. Tap a word for the longer explanation.':
    'ყველა სიტყვა, რომელსაც ეს აპლიკაცია იყენებს, ერთი წინადადებით. შეეხეთ სიტყვას უფრო ვრცელი ახსნისთვის.', // [native]
  'the glossary': 'ლექსიკონი', // [native]
  'Loading the glossary': 'ლექსიკონი იტვირთება', // [native]
  'Search': 'ძებნა', // [native]
  '{n} words match.': 'შესაბამისი სიტყვები: {n}.', // [native]
  '(also called {name})': '(სხვა სახელი: {name})', // [native]
  'There is no word with this name in the glossary.': 'ლექსიკონში ამ სახელით სიტყვა არ არის.', // [native]
  'Search the glossary for it': 'ლექსიკონში მოძებნა', // [native]

  // ---- how we test (HowWeTest.tsx, numbers.ts)
  'Before a number is shown, the method behind it is tested on the past: we hide what happened, let it forecast, then compare.':
    'სანამ ციფრს ვაჩვენებთ, მის უკან მდგომ მეთოდს წარსულზე ვამოწმებთ: ვმალავთ, რაც მოხდა, ვაპროგნოზებინებთ და შემდეგ ვადარებთ.', // [native]
  'We pretend it is the past': 'თავს ვიჩვენებთ, თითქოს წარსულში ვართ', // [native]
  'We pick a past month, or a car that already sold, and hide what happened next. The method forecasts with only what was known then, and we compare its answer with what really happened.':
    'ვირჩევთ წარსულ თვეს ან უკვე გაყიდულ მანქანას და ვმალავთ, რაც შემდეგ მოხდა. მეთოდი მხოლოდ იმით აპროგნოზებს, რაც მაშინ იყო ცნობილი, ჩვენ კი მის პასუხს რეალურად მომხდართან ვადარებთ.', // [native]
  'The word for it': 'ამის სახელი', // [native]
  '"8 in 10"': '„10-დან 8“', // [native]
  'Every forecast comes with a range that should catch 8 of every 10 real results. We count how many it really caught, and print that count next to it.':
    'ყოველ პროგნოზს თან ახლავს დიაპაზონი, რომელმაც ყოველი 10 რეალური შედეგიდან 8 უნდა დაიჭიროს. ვითვლით, რამდენი დაიჭირა სინამდვილეში, და ამ რიცხვს გვერდით ვწერთ.', // [native]
  'Too few means the range is too narrow; far more means it is wider than it needs to be.':
    'ძალიან ცოტა ნიშნავს, რომ დიაპაზონი ზედმეტად ვიწროა; ბევრად მეტი კი იმას, რომ საჭიროზე ფართოა.', // [native]
  '"Could not be told apart"': '„ვერ განვასხვავეთ“', // [native]
  'Two methods are compared over many separate blocks of time. When the range that should catch 95 in 100 of their differences includes no difference at all, the gap could be luck, and we say so.':
    'ორ მეთოდს დროის ბევრ ცალკეულ მონაკვეთზე ვადარებთ. როცა დიაპაზონი, რომელმაც მათი სხვაობების 100-დან 95 უნდა დაიჭიროს, ნულოვან სხვაობასაც მოიცავს, სხვაობა შეიძლება შემთხვევითი იყოს, და ამას პირდაპირ ვამბობთ.', // [native]
  'A first place that could not be told apart is not a win.':
    'პირველი ადგილი, რომელიც სხვებისგან ვერ განვასხვავეთ, გამარჯვება არ არის.', // [native]
  'A worked example: the resale price': 'გარჩეული მაგალითი: გადაყიდვის ფასი', // [native]
  'What is not tested': 'რა არ მოწმდება', // [native]
  'The live forecast for the coming months: those months have not happened, so no test has seen them.':
    'მომავალი თვეების მიმდინარე პროგნოზი: ეს თვეები ჯერ არ დამდგარა, ამიტომ არცერთ შემოწმებას არ უნახავს.', // [native]
  'See how the same methods did on past months': 'ნახეთ, როგორ გაართვეს თავი იმავე მეთოდებმა წარსულ თვეებზე', // [native]
  'The auction price: its test is not valid yet, so it is never called the best.':
    'აუქციონის ფასი: მისი შემოწმება ჯერ ვალიდური არ არის, ამიტომ მას არასდროს ვუწოდებთ საუკეთესოს.', // [native]
  'The profit on a deal: the simulated profit has never been checked against deals that really happened.':
    'გარიგების მოგება: სიმულირებული მოგება რეალურ გარიგებებთან არასდროს შემოწმებულა.', // [native]
  'The four words for how sure we are': 'ოთხი სიტყვა იმისთვის, რამდენად ვართ დარწმუნებული', // [native]
  'Every figure carries one of these words. Each word has a rule, printed with it, so you can check the word against the numbers.':
    'ყოველ ციფრს ამ სიტყვებიდან ერთ-ერთი ახლავს. თითოეულ სიტყვას თავისი წესი აქვს, რომელიც მასთან ერთად იწერება, ასე რომ სიტყვის შედარება ციფრებთან თავად შეგიძლიათ.', // [native]
  'The resale line on the Car page reads, for example: tested on so many sales, a typical miss of so much, and so many caught by its 8-in-10 range. Word by word:':
    'მანქანის გვერდზე გადაყიდვის ხაზი, მაგალითად, ასე იკითხება: შემოწმდა ამდენ გაყიდვაზე, ტიპური აცდენა ამდენია და 10-დან 8-ის დიაპაზონმა ამდენი დაიჭირა. სიტყვა-სიტყვით:', // [native]
  'Loading the test results': 'შემოწმების შედეგები იტვირთება', // [native]
  'Tested on': 'შემოწმდა', // [native] a heading over a count of sales
  'The resale method that comes first now': 'გადაყიდვის მეთოდი, რომელიც ახლა პირველია', // [native]
  'sales that already happened. It priced each car without seeing its real price.':
    'უკვე შემდგარი გაყიდვა. თითოეულ მანქანას ფასი ისე დაადო, რომ მისი რეალური ფასი არ უნახავს.', // [native] follows a count: Georgian keeps the noun singular after a numeral
  'Half of its prices were closer to the real price than this, half further away.':
    'მისი ფასების ნახევარი რეალურ ფასთან ამაზე ახლოს იყო, ნახევარი — უფრო შორს.', // [native]
  'Its 8-in-10 range should catch 80 of every 100 real prices; this is how many it did.':
    'მისმა 10-დან 8-ის დიაპაზონმა ყოველი 100 რეალური ფასიდან 80 უნდა დაიჭიროს; აი, რამდენი დაიჭირა.', // [native]
  'Tap any number to see how it was measured. Method: {name}.':
    'შეეხეთ ნებისმიერ ციფრს, რომ ნახოთ, როგორ გაიზომა. მეთოდი: {name}.', // [native]
  'How many sales that already happened the method was tested on.':
    'რამდენ უკვე შემდგარ გაყიდვაზე შემოწმდა მეთოდი.', // [native]
  'How many past sales {name} was tested on': 'რამდენ წარსულ გაყიდვაზე შემოწმდა. მეთოდი: {name}', // [native]
  'How far off {name} typically was from the real sale price':
    'ტიპურად რამდენით ცდებოდა რეალური გაყიდვის ფასისგან. მეთოდი: {name}', // [native]
  'How many real prices the 8-in-10 range of {name} caught, out of 100':
    'რამდენი რეალური ფასი დაიჭირა 10-დან 8-ის დიაპაზონმა, 100-დან. მეთოდი: {name}', // [native]
  'Each of these sales had already happened. The method priced the car without seeing its real price, and we compared. Method: {name}.':
    'თითოეული ეს გაყიდვა უკვე შემდგარი იყო. მეთოდმა მანქანას ფასი ისე დაადო, რომ რეალური ფასი არ უნახავს, ჩვენ კი შევადარეთ. მეთოდი: {name}.', // [native]
  'How far its price was from the real sale price, as a share of that price: half of its misses were smaller than this, half larger. Method: {name}.':
    'რამდენად შორს იყო მისი ფასი რეალური გაყიდვის ფასისგან, ამ ფასის წილად: მისი აცდენების ნახევარი ამაზე ნაკლები იყო, ნახევარი — მეტი. მეთოდი: {name}.', // [native]
  'Its 8-in-10 range should catch 80 of every 100 real prices. This is how many it caught. Method: {name}.':
    'მისმა 10-დან 8-ის დიაპაზონმა ყოველი 100 რეალური ფასიდან 80 უნდა დაიჭიროს. აი, რამდენი დაიჭირა. მეთოდი: {name}.', // [native]
  'It learned from {n} of our sales.': 'ისწავლა ჩვენს გაყიდვებზე, რაოდენობა: {n}.', // [native]
  'It was tested in {n} blocks of time, each one on sales it had not seen.':
    'შემოწმდა დროის მონაკვეთებში (სულ {n}), თითოეულში ისეთ გაყიდვებზე, რომლებიც არ უნახავს.', // [native]
  'Test run on {date}.': 'შემოწმების თარიღი: {date}.', // [native]

  // ---- did the AI beat simpler methods? (AiPage.tsx, aiResult.ts, numbers.ts)
  'The AI methods have no test results in this copy of the data, so there is nothing to compare yet. This page says so rather than showing an empty table.':
    'მონაცემების ამ ასლში AI მეთოდებს შემოწმების შედეგები არ აქვთ, ამიტომ შესადარებელი ჯერ არაფერია. ეს გვერდი ამას პირდაპირ ამბობს და ცარიელ ცხრილს არ აჩვენებს.', // [native]
  'The AI methods have no test results in this copy of the data.':
    'მონაცემების ამ ასლში AI მეთოდებს შემოწმების შედეგები არ აქვთ.', // [native]
  'the AI test results': 'AI-ის შემოწმების შედეგები', // [native]
  'Loading the AI test results': 'AI-ის შემოწმების შედეგები იტვირთება', // [native]
  'The answer': 'პასუხი', // [native]
  'Yes': 'დიახ', // [native]
  'No': 'არა', // [native]
  'Not clearly': 'ცალსახად არა', // [native]
  'Not checked': 'არ შემოწმებულა', // [native]
  'An AI method came first: {ai}. But a simpler method could not be told apart from it: {simple}.':
    'პირველი AI მეთოდი გავიდა: {ai}. მაგრამ უფრო მარტივი მეთოდი მისგან ვერ განვასხვავეთ: {simple}.', // [native]
  'An AI method came first: {ai}. Every simpler method was clearly behind it.':
    'პირველი AI მეთოდი გავიდა: {ai}. ყველა უფრო მარტივი მეთოდი მას აშკარად ჩამორჩა.', // [native]
  'A simpler method came first: {simple}. But an AI method could not be told apart from it: {ai}.':
    'პირველი უფრო მარტივი მეთოდი გავიდა: {simple}. მაგრამ AI მეთოდი მისგან ვერ განვასხვავეთ: {ai}.', // [native]
  'A simpler method came first: {simple}. Every AI method was clearly behind it.':
    'პირველი უფრო მარტივი მეთოდი გავიდა: {simple}. ყველა AI მეთოდი მას აშკარად ჩამორჩა.', // [native]
  'An AI method came first: {ai}. Whether its lead is real was not checked.':
    'პირველი AI მეთოდი გავიდა: {ai}. ნამდვილია თუ არა მისი უპირატესობა, არ შემოწმებულა.', // [native]
  'A simpler method came first: {simple}. Whether its lead is real was not checked.':
    'პირველი უფრო მარტივი მეთოდი გავიდა: {simple}. ნამდვილია თუ არა მისი უპირატესობა, არ შემოწმებულა.', // [native]
  'Every method was tested on the same {k} car models over the same {o} forecast months.':
    'ყველა მეთოდი შემოწმდა ერთსა და იმავე მანქანის მოდელებზე (სულ {k}) და ერთსა და იმავე საპროგნოზო თვეებზე (სულ {o}).', // [native]
  'The method that came first is clearly better than repeating last month: {a}% to {b}% less overall error.':
    'პირველი ადგილის მეთოდი აშკარად სჯობს ბოლო თვის გამეორებას: საერთო ცდომილება ნაკლებია, {a}% – {b}%.', // [native]
  'The method that came first could not be told apart from repeating last month.':
    'პირველი ადგილის მეთოდი ბოლო თვის გამეორებისგან ვერ განვასხვავეთ.', // [native]
  'The best of each kind': 'საუკეთესო თითოეული სახიდან', // [native]
  'Most accurate overall': 'საერთოდ ყველაზე ზუსტი', // [native]
  'Best method trained here': 'საუკეთესო მეთოდი, რომელიც აქ ივარჯიშა', // [native]
  'Best pretrained AI': 'საუკეთესო წინასწარ გაწვრთნილი AI', // [native]
  'Best simpler method': 'საუკეთესო უფრო მარტივი მეთოდი', // [native]
  'Overall error, cars a month per model': 'საერთო ცდომილება, მანქანა თვეში ერთ მოდელზე', // [native]
  'Ranked {r} of {n}': 'ადგილი {r} / {n}', // [native]
  'Why these scores differ from the Track record: they use a 28-month window (18 months to learn, 4 to forecast, 6 held back).':
    'რატომ განსხვავდება ეს შეფასებები შედეგების ისტორიისგან: აქ 28-თვიანი ფანჯარაა (18 თვე სწავლისთვის, 4 პროგნოზისთვის, 6 გადადებული შემოწმებისთვის).', // [native]
  'About the 28-month window': '28-თვიანი ფანჯრის შესახებ', // [native]
  'An AI method here needs 28 months of a car model’s history before it can be trained: 18 to learn from, 4 to forecast and 6 held back to check itself. Our records start in mid-2022, so every method was retested on this shorter, later set of months. Compare these scores with each other, not with the Track record. They are for one car model at a time: for the whole market or one body type there are too few separate histories to learn from.':
    'AI მეთოდს აქ გაწვრთნამდე მანქანის მოდელის 28 თვის ისტორია სჭირდება: 18 სწავლისთვის, 4 პროგნოზისთვის და 6 გადადებული თავის შესამოწმებლად. ჩვენი ჩანაწერები 2022 წლის შუიდან იწყება, ამიტომ ყველა მეთოდი ხელახლა შემოწმდა ამ უფრო მოკლე და გვიანდელ თვეებზე. ეს შეფასებები ერთმანეთს შეადარეთ და არა შედეგების ისტორიას. ისინი თითო მანქანის მოდელზეა: მთელი ბაზრისთვის ან ძარის ერთი ტიპისთვის სასწავლად ცალკეული ისტორიები ძალიან ცოტაა.', // [native]
  'The AI methods were trained and tested on our training computer. This page shows their stored test results; they are not run again for each question.':
    'AI მეთოდები ჩვენს სავარჯიშო კომპიუტერზე გაიწვრთნა და შემოწმდა. ეს გვერდი მათ შენახულ შემოწმების შედეგებს აჩვენებს; ყოველ კითხვაზე ხელახლა არ ეშვება.', // [native]
  'See the full table': 'სრული ცხრილის ნახვა', // [native]
  'overall error, cars a month per model': 'საერთო ცდომილება, მანქანა თვეში ერთ მოდელზე', // [native]
  'against repeating last month': 'ბოლო თვის გამეორებასთან შედარებით', // [native] spec 8.4 (MASE)
  'Best first. What the columns mean:': 'საუკეთესო პირველია. რას ნიშნავს სვეტები:', // [native]
  'Against repeating last month divides each miss by how much sales usually move from one month to the next. Four months ahead every method is above 1, so compare the rows with each other.':
    '„ბოლო თვის გამეორებასთან შედარებით“ ყოველ აცდენას ყოფს იმაზე, რამდენით იცვლება გაყიდვები ჩვეულებრივ ერთი თვიდან მეორემდე. ოთხი თვით წინ ყველა მეთოდი 1-ზე მეტია, ამიტომ რიგები ერთმანეთს შეადარეთ.', // [native]
  'Every method, the same months': 'ყველა მეთოდი, ერთი და იგივე თვეები', // [native]
  'Overall error: {name}': 'საერთო ცდომილება. მეთოდი: {name}', // [native]
  'Against repeating last month: {name}': 'ბოლო თვის გამეორებასთან შედარებით. მეთოდი: {name}', // [native]
  'Typical miss: {name}': 'ტიპური აცდენა. მეთოდი: {name}', // [native]
  'Direction right: {name}': 'სწორი მიმართულება. მეთოდი: {name}', // [native]
  'How far the whole forecast of this method, its middle and its range, was from what really sold, in cars a month for one car model. Lower is better. Method: {name}.':
    'რამდენად შორს იყო ამ მეთოდის მთელი პროგნოზი — მისი შუა და დიაპაზონი — რეალურად გაყიდულისგან, მანქანებში თვეში ერთ მანქანის მოდელზე. ნაკლები სჯობს. მეთოდი: {name}.', // [native]
  'The miss of this method divided by the miss of simply repeating last month. Below 1 would mean it beats that rule; four months ahead every method is above 1, so compare the rows with each other. Method: {name}.':
    'ამ მეთოდის აცდენა გაყოფილი უბრალოდ ბოლო თვის გამეორების აცდენაზე. 1-ზე ნაკლები ნიშნავს, რომ ამ წესს სჯობს; ოთხი თვით წინ ყველა მეთოდი 1-ზე მეტია, ამიტომ რიგები ერთმანეთს შეადარეთ. მეთოდი: {name}.', // [native]
  'How far off this method typically was, as a share of what really sold. Lower is better. Method: {name}.':
    'ტიპურად რამდენით ცდებოდა ეს მეთოდი, რეალურად გაყიდულის წილად. ნაკლები სჯობს. მეთოდი: {name}.', // [native]
  'How often this method called the direction right: whether sales would go up or down. Higher is better. Method: {name}.':
    'რამდენად ხშირად გამოიცნო ამ მეთოდმა მიმართულება: გაიზრდებოდა თუ შემცირდებოდა გაყიდვები. მეტი სჯობს. მეთოდი: {name}.', // [native]
  'Overall error of {name}, in cars a month for one model - lower is better - {level}':
    'საერთო ცდომილება, მანქანა თვეში ერთ მოდელზე - ნაკლები სჯობს - {level}. მეთოდი: {name}', // [native]
  'Miss of {name} against repeating last month - lower is better - {level}':
    'აცდენა ბოლო თვის გამეორებასთან შედარებით - ნაკლები სჯობს - {level}. მეთოდი: {name}', // [native]
  'Typical miss of {name} - lower is better - {level}':
    'ტიპური აცდენა - ნაკლები სჯობს - {level}. მეთოდი: {name}', // [native]
  'How often {name} called the direction right - {level}':
    'რამდენად ხშირად გამოიცნო მიმართულება - {level}. მეთოდი: {name}', // [native]
  'Every method on this page was tested on the same car models and the same months, so the rows can be compared with each other but not with the Track record.':
    'ამ გვერდზე ყველა მეთოდი ერთსა და იმავე მანქანის მოდელებზე და ერთსა და იმავე თვეებზე შემოწმდა, ამიტომ რიგები ერთმანეთს შეიძლება შევადაროთ, შედეგების ისტორიას კი — არა.', // [native]
  'Ranked {r} of {n} on overall error.': 'საერთო ცდომილებით ადგილი {r} / {n}.', // [native]
  'It came first.': 'პირველი გავიდა.', // [native]
  '{n} other methods could not be told apart from it.': 'მისგან ვერ განვასხვავეთ სხვა მეთოდები, რაოდენობა: {n}.', // [native]
  'It could not be told apart from the method that came first: {leader}.':
    'ვერ განვასხვავეთ პირველი ადგილის მეთოდისგან: {leader}.', // [native]
  'It is clearly behind the method that came first: {leader}.':
    'აშკარად ჩამორჩება პირველი ადგილის მეთოდს: {leader}.', // [native]
  'Tested on {k} car models over {o} forecast months, every method on the same ones.':
    'შემოწმდა მანქანის მოდელებზე (სულ {k}) და საპროგნოზო თვეებზე (სულ {o}); ყველა მეთოდი — ერთსა და იმავეზე.', // [native]
  'Each test used 18 months to learn, 4 to forecast and 6 held back.':
    'ყოველ შემოწმებაში 18 თვე სწავლისთვის იყო, 4 — პროგნოზისთვის, 6 კი გადადებული.', // [native]

  // ---- where the data comes from (DataSources.tsx)
  'Each source below says what it holds and, where we know it, how recent it is. Tap a source for the longer explanation.':
    'ქვემოთ თითოეული წყარო ამბობს, რას შეიცავს და, სადაც ვიცით, რამდენად ახალია. შეეხეთ წყაროს უფრო ვრცელი ახსნისთვის.', // [native]
  'the list of data sources': 'მონაცემთა წყაროების სია', // [native]
  'Loading the list of data sources': 'მონაცემთა წყაროების სია იტვირთება', // [native]
  'Sales from {from} to {to}.': 'გაყიდვები, პერიოდი: {from} – {to}.', // [native]
  'This copy was taken on {date}.': 'ეს ასლი აღებულია: {date}.', // [native]
  'The figures on screen come from the copy taken on {date}.':
    'ეკრანზე ნაჩვენები ციფრები ამ ასლიდანაა. აღების თარიღი: {date}.', // [native]
  'The list of data sources is not available yet.': 'მონაცემთა წყაროების სია ჯერ ხელმისაწვდომი არ არის.', // [native]
  'the data dates': 'მონაცემების თარიღები', // [native]

  // ---- presenter walk (PresenterWalk.tsx)
  '1. The car': '1. მანქანა', // [native]
  'Paste the VIN from the auction listing and your repair estimate. The app finds the car, its model and its years, and prices it. We never guess repairs: there is no bid without one.':
    'ჩასვით VIN აუქციონის განცხადებიდან და თქვენი შეკეთების შეფასება. აპლიკაცია პოულობს მანქანას, მის მოდელსა და წლებს და აფასებს მას. შეკეთებას არასდროს ვვარაუდობთ: მის გარეშე მაქსიმალური ფასი არ გამოითვლება.', // [native]
  'Open the example car: {car}': 'მაგალითის გახსნა. მანქანა: {car}', // [native]
  'Open the Car page': 'მანქანის გვერდის გახსნა', // [native]
  '2. The price and its range': '2. ფასი და მისი დიაპაზონი', // [native]
  'The resale price is what the car is likely to sell for in Rustavi on the date it is expected to sell, measured from how long our own cars took from the auction to the sale. Under it sits one range: 8 in 10 such cars sell inside it.':
    'გადაყიდვის ფასი არის ის, რა ფასადაც მანქანა სავარაუდოდ გაიყიდება რუსთავში მოსალოდნელი გაყიდვის დღეს. ეს დღე იზომება იმით, რამდენ ხანში გადიოდნენ ჩვენი მანქანები აუქციონიდან გაყიდვამდე. მის ქვეშ ერთი დიაპაზონია: ასეთი მანქანების 10-დან 8 მის ფარგლებში იყიდება.', // [native]
  'See it on the example car': 'ნახეთ მაგალითის მანქანაზე', // [native]
  '3. The bid and what it rests on': '3. მაქსიმალური ფასი და რას ეყრდნობა', // [native]
  '"Bid up to" is the most you can pay and still keep your profit: the resale price when it sells, minus the cost of getting it here, your repairs and a repair contingency, your profit, and a safety cushion.':
    '„შეთავაზება მაქსიმუმ“ არის ყველაზე მეტი, რისი გადახდაც შეგიძლიათ ისე, რომ მოგება შეინარჩუნოთ: გადაყიდვის ფასი გაყიდვისას, გამოკლებული აქ ჩამოტანის ხარჯი, თქვენი შეკეთება და შეკეთების რეზერვი, თქვენი მოგება და უსაფრთხოების მარაგი.', // [native]
  'The cost of money while the car waits to sell is shown on its own line. It is not taken off the bid.':
    'ფულის ღირებულება, სანამ მანქანა გაყიდვას ელოდება, ცალკე ხაზზეა ნაჩვენები. მაქსიმალურ ფასს არ აკლდება.', // [native]
  'Open "How the bid is built"': '„როგორ იგება მაქსიმალური ფასი“ — გახსნა', // [native]
  '4. The market, next 4 months': '4. ბაზარი, მომდევნო 4 თვე', // [native]
  'Will sales rise or fall? One answer for the whole market, then one line per body type. These months have not happened yet, so no test has seen them; the Track record shows how the same methods did on past months.':
    'გაიზრდება თუ შემცირდება გაყიდვები? ერთი პასუხი მთელი ბაზრისთვის, შემდეგ თითო ხაზი ძარის თითოეული ტიპისთვის. ეს თვეები ჯერ არ დამდგარა, ამიტომ არცერთ შემოწმებას არ უნახავს; შედეგების ისტორია აჩვენებს, როგორ გაართვეს თავი იმავე მეთოდებმა წარსულ თვეებზე.', // [native]
  'Open the Market page': 'ბაზრის გვერდის გახსნა', // [native]
  '5. How we test': '5. როგორ ვამოწმებთ', // [native]
  'Every method is tested by pretending it is the past: we hide what happened, let it forecast, and compare. That is where "8 in 10", "typical miss" and "could not be told apart" come from.':
    'ყოველ მეთოდს ისე ვამოწმებთ, თითქოს წარსულში ვიყოთ: ვმალავთ, რაც მოხდა, ვაპროგნოზებინებთ და ვადარებთ. აქედან მოდის „10-დან 8“, „ტიპური აცდენა“ და „ვერ განვასხვავეთ“.', // [native]
  'Open How we test': '„როგორ ვამოწმებთ“ — გახსნა', // [native]
  '6. What we do not know': '6. რა არ ვიცით', // [native]
  'Early signals: in our own data they have not yet been shown to come before a real rise. They are leads, not facts.':
    'ადრეული სიგნალები: ჩვენს მონაცემებში ჯერ არ დადასტურებულა, რომ ისინი რეალურ ზრდას წინ უსწრებენ. ეს მინიშნებებია და არა ფაქტები.', // [native]
  'Open the AI result': 'AI-ის შედეგის გახსნა', // [native]
  'slide': 'სლაიდი', // [native]
  'Steps': 'ნაბიჯები', // [native]
  'Use the left and right arrow keys to move between steps.':
    'ნაბიჯებს შორის გადასასვლელად გამოიყენეთ მარცხენა და მარჯვენა ისრები.', // [native]

  // ---- UX refactor 2026-10-21 (insights): on-demand method score, LoadingState subjects
  'the test results': 'შემოწმების შედეგები', // [native]
  'How did it score?': 'როგორი შედეგი აჩვენა?', // [native]
};
