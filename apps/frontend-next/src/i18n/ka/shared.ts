/**
 * Georgian for the strings rendered by shared/ components: confidence words and their printed
 * rules, number and date words, failure states, sheet section headings, tour chrome.
 * Owner: WP1 (WP1-maint in stages B-C, WP11 in stage D). Merged by Demand Lab
 * (src/i18n/index.ts) and by VIN Oracle (`@dl/i18n/ka/shared`).
 *
 * A string two packages need goes here (spec 9.1): ask WP1-maint.
 * Every line marked [native] is a draft a native Georgian speaker must confirm before release
 * (decision D3); WP11 lists them in docs/ka-terms-review.md.
 * No case suffix is ever glued after a {placeholder} (spec 9.2): label constructions only.
 */
export const SHARED: Record<string, string> = {
  // ---- confidence words (spec 5.6, 8.3)
  'Solid': 'მყარი', // [native]
  'Rough': 'მიახლოებითი', // [native]
  'Guess': 'ვარაუდი', // [native]
  'Not tested yet': 'ჯერ არ შემოწმებულა', // [native]
  'Confidence: {level}': 'სანდოობა: {level}', // [native]
  'This is {level} because:': 'დონე „{level}“, რადგან:', // [native]
  '{level} because: {reasons}.': '{level}, რადგან: {reasons}.', // [native]
  'Rule: {rule}': 'წესი: {rule}', // [native]

  // ---- the printed rules (constants filled in from confidence.ts)
  'Solid: tested on at least {n} cases, its 8-in-10 range caught between {lo} and {hi} in 100, typically off by {miss} or less, nothing rough, and priced from this model’s own data.':
    'მყარი: შემოწმებულია არანაკლებ {n} შემთხვევაზე; 10-დან 8-ის დიაპაზონმა 100 შედეგიდან დაიჭირა არანაკლებ {lo} და არაუმეტეს {hi}; ტიპური აცდენა არაუმეტეს {miss}; არაფერია მიახლოებითი; ფასი ამ მოდელის საკუთარი მონაცემებით არის გამოთვლილი.', // [native]
  'Rough: tested, but short of Solid on at least one of: at least {n} cases, an 8-in-10 range that caught between {lo} and {hi} in 100, typically off by {miss} or less, nothing rough.':
    'მიახლოებითი: შემოწმებულია, მაგრამ მყარის ერთ პირობას მაინც ვერ აკმაყოფილებს: არანაკლებ {n} შემთხვევა; 10-დან 8-ის დიაპაზონი, რომელმაც 100 შედეგიდან დაიჭირა არანაკლებ {lo} და არაუმეტეს {hi}; ტიპური აცდენა არაუმეტეს {miss}; არაფერი მიახლოებითი.', // [native]
  'Guess: estimated beyond the cars we have seen listed, or from other models or a broader group, or the car is not in our model list.':
    'ვარაუდი: შეფასებულია იმ მანქანების მიღმა, რაც განცხადებებში გვინახავს, ან სხვა მოდელებით ან უფრო ფართო ჯგუფით, ან მანქანა ჩვენს მოდელების სიაში არ არის.', // [native]
  'Not tested yet: no valid test, or in testing it was typically off by more than {untested}.':
    'ჯერ არ შემოწმებულა: ვალიდური ტესტი არ არის, ან ტესტში ტიპური აცდენა აღემატებოდა ზღვარს: {untested}.', // [native]
  'A combined number takes the weakest level of its parts.':
    'შედგენილი რიცხვი იღებს თავისი ნაწილებიდან ყველაზე სუსტის დონეს.', // [native]

  // ---- reasons (confidence.ts REASON_TEXT)
  'there are no test results for it yet': 'მისთვის ტესტის შედეგები ჯერ არ არის', // [native]
  'its test is not valid yet': 'მისი ტესტი ჯერ ვალიდური არ არის', // [native]
  'in testing it was typically off by more than the whole value':
    'ტესტში ჩვეულებრივ მთელ მნიშვნელობაზე მეტით ცდებოდა', // [native]
  'it was tested on fewer than {n} cases': 'შემოწმდა ნაკლებ შემთხვევაზე, ვიდრე {n}', // [native]
  'in testing it was typically off by more than {miss}':
    'ტესტში ტიპური აცდენა აღემატებოდა ზღვარს: {miss}', // [native]
  'its 8-in-10 range caught too few real results: it is too narrow':
    'მისმა 10-დან 8-ის დიაპაზონმა ძალიან ცოტა რეალური შედეგი დაიჭირა: ზედმეტად ვიწროა', // [native]
  'its 8-in-10 range is wider than it needs to be': 'მისი 10-დან 8-ის დიაპაზონი საჭიროზე ფართოა', // [native]
  'it rests on a rough input': 'ეყრდნობა მიახლოებით მონაცემს', // [native]
  'the cost of getting it here is a placeholder, not past shipments':
    'აქ ჩამოტანის ხარჯი დროებითი შეფასებაა და არა წარსული გადაზიდვები', // [native]
  'there is no time-to-sell estimate, so the cost of money is not charged':
    'გაყიდვის ვადის შეფასება არ არის, ამიტომ ფულის ღირებულება არ არის გათვალისწინებული', // [native]
  'few cars a month sell at this level': 'ამ დონეზე თვეში ცოტა მანქანა იყიდება', // [native]
  'it could not be told apart from repeating last month':
    'ბოლო თვის გამეორებისგან ვერ განვასხვავეთ', // [native]
  'it is estimated beyond the cars we have seen listed': 'შეფასებულია იმ მანქანების მიღმა, რაც განცხადებებში გვინახავს', // [native]
  'it is priced from similar models, not this one':
    'ფასი მსგავსი მოდელებით არის გამოთვლილი და არა ამ მოდელით', // [native]
  'this car is not in our model list': 'ეს მანქანა ჩვენს მოდელების სიაში არ არის', // [native]
  'it takes the weakest of its parts': 'იღებს თავისი ნაწილებიდან ყველაზე სუსტის დონეს', // [native]

  // ---- numbers, chances, dates (shared/fmt.ts, ChanceMeter, RangeBar)
  '{n} in 100': '100-დან {n}', // [native]
  'more than 99': '99-ზე მეტი', // [native] a chance never printed as 100 in 100
  'less than 1': '1-ზე ნაკლები', // [native] a chance never printed as 0 in 100
  '{n} in 100 that {event}': '100-დან {n}, რომ {event}', // [native]
  '8 in 10: {lo} - {hi}': '10-დან 8: {lo} - {hi}',
  'likely': 'სავარაუდოა', // [native]
  'unlikely': 'ნაკლებად სავარაუდოა', // [native]
  'too close to call': 'ძნელი სათქმელია', // [native]
  'could not be told apart': 'ვერ განვასხვავეთ',
  '1 day old': '1 დღის ძველი', // [native]
  '{n} days old': '{n} დღის ძველი', // [native]
  'not available': 'არ არის ხელმისაწვდომი',
  '{label}, {value}, explain': '{label}, {value}, ახსნა',

  // ---- sheets (NumberSheet, ModelSheet, TermSheet, ScreenSheet, Sheet)
  'Back': 'უკან',
  'Close': 'დახურვა',
  'Explanation trail': 'ახსნის გზა', // [native]
  'Why this number?': 'რატომ ეს რიცხვი?',
  'About this screen': 'ამ ეკრანის შესახებ',
  'How it is built': 'როგორ არის აგებული',
  'Your settings': 'თქვენი პარამეტრები',
  'How sure': 'რამდენად დარწმუნებული ვართ', // [native]
  'Which methods': 'რომელი მეთოდები',
  'Made by': 'გამოთვლილია მეთოდით:', // [native]
  'Next best': 'შემდეგი საუკეთესო:', // [native]
  'Other methods said': 'სხვა მეთოდების შედეგი:', // [native]
  'What data': 'რა მონაცემები',
  'When not to trust it': 'როდის არ უნდა ვენდოთ', // [native]
  'Nothing specific to this answer.': 'ამ პასუხისთვის განსაკუთრებული არაფერია.',
  'For technical readers': 'ტექნიკური მკითხველისთვის',
  'Ask in plain words': 'ახსნა მარტივი სიტყვებით', // [native]
  'In plain words': 'მარტივი სიტყვებით',
  'Writing…': 'იწერება…',
  'The plain-words answer could not be written just now.':
    'მარტივი სიტყვებით პასუხი ახლა ვერ დაიწერა.',
  'This explanation could not be built from the answer on screen.':
    'ეკრანზე არსებული პასუხიდან ეს ახსნა ვერ აიგო.',
  'This number is not on the page any more. Open the car again to see it.':
    'ეს რიცხვი გვერდზე აღარ არის. სანახავად მანქანა თავიდან გახსენით.',
  'This explanation is not available on this page.': 'ეს ახსნა ამ გვერდზე ხელმისაწვდომი არ არის.',
  'This explanation is being rebuilt.': 'ეს ახსნა ხელახლა იქმნება.',
  'English only': 'მხოლოდ ინგლისურად',
  'Georgian only': 'მხოლოდ ქართულად', // [native]
  'The photo did not load': 'ფოტო ვერ ჩაიტვირთა', // [native]
  'Used for': 'გამოიყენება',
  'Where it runs': 'სად მუშაობს',
  'Runs on this server': 'მუშაობს ამ სერვერზე',
  'Runs on our training computer': 'მუშაობს ჩვენს სავარჯიშო კომპიუტერზე', // [native]
  'Someone else’s service': 'სხვისი სერვისი',
  'fell back to {name}': 'ჩაანაცვლა მეთოდმა: {name}', // [native]
  'Checking the test results…': 'ტესტის შედეგებს ვამოწმებთ…',
  'Test results are not in this saved copy.': 'ამ შენახულ ასლში ტესტის შედეგები არ არის.', // [native]
  'The test results could not be loaded.': 'ტესტის შედეგები ვერ ჩაიტვირთა.',
  'no test results.': 'ტესტის შედეგები არ არის.',
  'What data it reads': 'რა მონაცემებს კითხულობს',
  'The logic': 'ლოგიკა',
  'Good at': 'რაში არის კარგი', // [native]
  'Shown on': 'სად ჩანს',
  'Related': 'დაკავშირებული',
  'Words used': 'გამოყენებული სიტყვები',
  'Reads {n} records.': 'კითხულობს {n} ჩანაწერს.',
  'The data block could not be read.': 'მონაცემების ბლოკი ვერ წავიკითხეთ.',
  'There is no description of {id} yet.': 'აღწერა ჯერ არ არის: {id}.',
  'There is no glossary entry for {id} yet.': 'ლექსიკონში ჯერ არ არის: {id}.',
  'Statisticians call it': 'სტატისტიკოსები მას უწოდებენ',
  'Methods that use this word': 'მეთოდები, რომლებიც ამ სიტყვას იყენებს',
  'not in the methods list': 'მეთოდების სიაში არ არის',
  'No explanation is available for this yet.': 'ამის ახსნა ჯერ არ არის.',
  'More': 'მეტი',
  'more': 'მეტი',

  // ---- failure and loading states (spec 4.21)
  'Loading': 'იტვირთება',
  'Updating…': 'ახლდება…',
  'Try again': 'სცადეთ თავიდან',
  'Could not load {what}: {why}. This is missing, not zero.':
    'ვერ ჩაიტვირთა: {what} ({why}). ეს მონაცემი აკლია და არა ნულია.', // [native]
  'server unreachable': 'სერვერი მიუწვდომელია',
  'the server took longer than 15 seconds': 'სერვერს 15 წამზე მეტი დასჭირდა',
  'the server answered with an error': 'სერვერმა შეცდომით უპასუხა',
  'something went wrong': 'რაღაც შეცდომა მოხდა',
  'Cannot reach the price server. Nothing on this screen is current.':
    'ფასების სერვერთან კავშირი ვერ დამყარდა. ამ ეკრანზე არაფერია განახლებული.',

  // ---- fefix1: the short busy words several packages use, and a flag code nobody has words for yet
  'Loading…': 'იტვირთება…',
  'Saving…': 'ინახება…',
  'another technical reason': 'სხვა ტექნიკური მიზეზი', // [native]

  // ---- charts
  'Read as a table': 'ცხრილის სახით',
  'Show the chart': 'გრაფიკის ჩვენება',
  'Read this chart': 'როგორ წავიკითხოთ ეს გრაფიკი',

  // ---- start here, tour
  'Start here': 'დაიწყეთ აქედან',
  'Try an example': 'სცადეთ მაგალითი',
  'Show me around': 'მაჩვენე, როგორ მუშაობს', // [native]
  'Got it, hide this': 'გასაგებია, დამალე',
  '{i} of {n}': '{i} / {n}',
  'Next': 'შემდეგი',
  'Done': 'დასრულება',
  'Skip tour': 'ტურის გამოტოვება',

  // ---- stage-B stubs
  'Coming soon': 'მალე',
  'This page is being rebuilt. The old screens stay in the app until it is ready.':
    'ეს გვერდი ხელახლა იქმნება. ძველი ეკრანები აპლიკაციაში რჩება, სანამ ის მზად იქნება.',
};
