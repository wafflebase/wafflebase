import type { FormSettings } from '@wafflebase/core/forms';
import type { TemplateSeed } from '../../types';

/**
 * More form templates: invitations, hiring, feedback, bookings, bug triage,
 * time off and volunteering. Same conventions as `./core.ts`: fixed,
 * readable 8-character ids (answers, response columns and branch targets are
 * keyed by them), no `timeZone` (a template does not know where its author
 * is; "Use template" gives the copy the user's browser zone, so slot times
 * read in local time).
 */

/** Settings every template starts from: open, link-shared, no notification. */
function linkSettings(
  confirmationMessage: string,
  closedMessage: string,
): FormSettings {
  return {
    audience: 'link',
    oneResponsePerMember: false,
    accepting: true,
    confirmationMessage,
    closedMessage,
  };
}

/** One statement on a five-point agreement scale. */
const AGREE = {
  min: 1,
  max: 5,
  minLabel: 'Strongly disagree',
  maxLabel: 'Strongly agree',
};

const celebrationRsvp: TemplateSeed = {
  slug: 'celebration-rsvp',
  title: 'Celebration RSVP',
  description:
    'A warm reply card for a birthday, wedding or dinner: yes or no, who is coming and a note for the hosts. Guests who decline skip straight to the note.',
  category: 'personal/travel-events',
  tags: ['form', 'rsvp', 'party', 'invitation'],
  content: {
    kind: 'form',
    definition: {
      title: "You're invited",
      description:
        'Join us to celebrate. Please reply by the date on your invitation so we can plan food and seating.',
      items: [
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Your name',
          required: true,
        },
        {
          id: 'qreply01',
          kind: 'question',
          type: 'choice',
          title: 'Can you make it?',
          required: true,
          options: [
            {
              id: 'oaccept1',
              label: "Yes, I'll be there",
              goTo: { kind: 'section', sectionId: 'sparty01' },
            },
            {
              id: 'odecline',
              label: "Sorry, I can't make it",
              goTo: { kind: 'section', sectionId: 'snote001' },
            },
          ],
          branching: true,
        },
        {
          id: 'sparty01',
          kind: 'section',
          title: 'Your party',
          description: 'Tell us who to expect.',
        },
        {
          id: 'qcount01',
          kind: 'question',
          type: 'dropdown',
          title: 'How many people, including you?',
          required: true,
          options: [
            { id: 'ocount01', label: '1' },
            { id: 'ocount02', label: '2' },
            { id: 'ocount03', label: '3' },
            { id: 'ocount04', label: '4' },
          ],
        },
        {
          id: 'qguests1',
          kind: 'question',
          type: 'short',
          title: 'Names of your guests',
          description: 'So we can write place cards.',
          required: false,
        },
        {
          id: 'qdiet001',
          kind: 'question',
          type: 'short',
          title: 'Allergies or dietary needs',
          description: 'For anyone in your party.',
          required: false,
        },
        {
          id: 'snote001',
          kind: 'section',
          title: 'A note for the hosts',
        },
        {
          id: 'qnote001',
          kind: 'question',
          type: 'paragraph',
          title: 'Anything you would like to say?',
          description: 'A wish, a memory or a song request.',
          required: false,
        },
      ],
      theme: { preset: 'maple', fonts: 'rounded', background: 'tinted' },
      settings: linkSettings(
        'Thank you for replying. We will send final details to everyone attending a few days before.',
        'RSVPs are closed. If your plans have changed, please contact the hosts directly.',
      ),
    },
  },
};

const jobApplication: TemplateSeed = {
  slug: 'job-application',
  title: 'Job Application',
  description:
    'A two-page application: contact details first, then experience, a résumé link and a short motivation. Enough to shortlist fairly without a long questionnaire.',
  category: 'people/hiring',
  tags: ['form', 'hiring', 'application', 'recruiting'],
  content: {
    kind: 'form',
    definition: {
      title: 'Job application',
      description:
        'Thanks for your interest in joining us. This takes about five minutes, and a person reads every application.',
      items: [
        {
          id: 'qrole001',
          kind: 'question',
          type: 'short',
          title: 'Which role are you applying for?',
          required: true,
        },
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Full name',
          required: true,
        },
        {
          id: 'qemail01',
          kind: 'question',
          type: 'short',
          title: 'Email',
          required: true,
          validation: { kind: 'email' },
        },
        {
          id: 'qphone01',
          kind: 'question',
          type: 'short',
          title: 'Phone',
          description: 'Include the country code if you are abroad.',
          required: false,
        },
        {
          id: 'qwhere01',
          kind: 'question',
          type: 'short',
          title: 'Where are you based?',
          description: 'City and country.',
          required: true,
        },
        {
          id: 'sexper01',
          kind: 'section',
          title: 'Your experience',
          description: 'Share what you would like us to see.',
        },
        {
          id: 'qresume1',
          kind: 'question',
          type: 'short',
          title: 'Link to your résumé or CV',
          description: 'A shared file, a personal site or a LinkedIn profile.',
          required: true,
          validation: { kind: 'url' },
        },
        {
          id: 'qwork001',
          kind: 'question',
          type: 'short',
          title: 'Portfolio or examples of your work',
          description: 'A GitHub profile, a case study or anything else.',
          required: false,
          validation: { kind: 'url' },
        },
        {
          id: 'qyears01',
          kind: 'question',
          type: 'choice',
          title: 'Years of relevant experience',
          required: true,
          options: [
            { id: 'oyears01', label: 'Less than 1 year' },
            { id: 'oyears02', label: '1–3 years' },
            { id: 'oyears03', label: '3–6 years' },
            { id: 'oyears04', label: 'More than 6 years' },
          ],
        },
        {
          id: 'qwhy0001',
          kind: 'question',
          type: 'paragraph',
          title: 'Why does this role interest you?',
          description: 'A few sentences is plenty.',
          required: true,
          validation: { kind: 'length', max: 2000 },
        },
        {
          id: 'qstart01',
          kind: 'question',
          type: 'date',
          title: 'Earliest start date',
          required: false,
        },
        {
          id: 'qrights1',
          kind: 'question',
          type: 'choice',
          title: 'Are you legally able to work where this role is based?',
          required: true,
          options: [
            { id: 'orights1', label: 'Yes' },
            { id: 'orights2', label: 'No, I would need sponsorship' },
            { id: 'orights3', label: 'Not sure' },
          ],
        },
      ],
      theme: { preset: 'denim', fonts: 'serif-title' },
      settings: linkSettings(
        'Thank you for applying. We review applications every week and will reply to you by email either way.',
        'This role is no longer taking applications. Thank you for your interest.',
      ),
    },
  },
};

const trainingFeedback: TemplateSeed = {
  slug: 'training-feedback',
  title: 'Training Feedback',
  description:
    'End-of-session feedback for a course, class or workshop: an overall rating, three agreement scales, the pace and two open answers for the trainer.',
  category: 'education/classroom-admin',
  tags: ['form', 'training', 'feedback', 'course'],
  content: {
    kind: 'form',
    definition: {
      title: 'Training feedback',
      description:
        'Help us make the next session better. It takes two minutes, and answers are anonymous unless you add your name.',
      items: [
        {
          id: 'qcourse1',
          kind: 'question',
          type: 'short',
          title: 'Which session did you attend?',
          required: true,
        },
        {
          id: 'qrate001',
          kind: 'question',
          type: 'rating',
          title: 'Overall, how was the session?',
          required: true,
          rating: { max: 5 },
        },
        {
          id: 'qrelev01',
          kind: 'question',
          type: 'scale',
          title: 'The content was relevant to my work or studies.',
          required: true,
          scale: { ...AGREE },
        },
        {
          id: 'qclear01',
          kind: 'question',
          type: 'scale',
          title: 'The trainer explained things clearly.',
          required: true,
          scale: { ...AGREE },
        },
        {
          id: 'qapply01',
          kind: 'question',
          type: 'scale',
          title: 'I can put what I learned into practice.',
          required: true,
          scale: { ...AGREE },
        },
        {
          id: 'qpace001',
          kind: 'question',
          type: 'choice',
          title: 'How was the pace?',
          required: false,
          options: [
            { id: 'oslow001', label: 'Too slow' },
            { id: 'oright01', label: 'About right' },
            { id: 'ofast001', label: 'Too fast' },
          ],
        },
        {
          id: 'quseful1',
          kind: 'question',
          type: 'paragraph',
          title: 'What was most useful?',
          required: false,
        },
        {
          id: 'qchange1',
          kind: 'question',
          type: 'paragraph',
          title: 'What would you change?',
          required: false,
        },
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Your name',
          description: 'Leave blank to stay anonymous.',
          required: false,
        },
      ],
      theme: { preset: 'maple', fonts: 'serif-title' },
      settings: linkSettings(
        'Thank you. Your feedback goes straight to the trainer and shapes the next session.',
        'Feedback for this session has closed. Thank you for attending.',
      ),
    },
  },
};

const npsSurvey: TemplateSeed = {
  slug: 'nps-survey',
  title: 'NPS Survey',
  description:
    'The classic Net Promoter question on a 0–10 scale, one follow-up asking why, and an optional email for a reply. Short enough to send after every order or release.',
  category: 'sales/customer-feedback',
  tags: ['form', 'nps', 'survey', 'customer'],
  content: {
    kind: 'form',
    definition: {
      title: "Tell us how we're doing",
      description:
        'One score and a sentence or two. Under a minute, and every answer is read.',
      items: [
        {
          id: 'qscore01',
          kind: 'question',
          type: 'scale',
          title: 'How likely are you to recommend us to a friend or colleague?',
          required: true,
          scale: {
            min: 0,
            max: 10,
            minLabel: 'Not at all likely',
            maxLabel: 'Extremely likely',
          },
        },
        {
          id: 'qreason1',
          kind: 'question',
          type: 'paragraph',
          title: 'What is the main reason for your score?',
          required: false,
        },
        {
          id: 'qbetter1',
          kind: 'question',
          type: 'paragraph',
          title: 'What is one thing we could do better?',
          required: false,
        },
        {
          id: 'qemail01',
          kind: 'question',
          type: 'short',
          title: 'Email',
          description: 'Only if you are happy for us to reply.',
          required: false,
          validation: { kind: 'email' },
        },
      ],
      theme: { preset: 'plain', accent: '#1F6F6B' },
      settings: linkSettings(
        'Thank you. Your answer helps us decide what to work on next.',
        'This survey has closed. Thank you for taking the time.',
      ),
    },
  },
};

const workshopSignUp: TemplateSeed = {
  slug: 'workshop-sign-up',
  title: 'Workshop Sign-up',
  description:
    'Let people book a workshop session first come, first served. Each slot seats twelve, and anyone who picks a full one joins its waitlist.',
  category: 'work/retro-workshop',
  tags: ['form', 'workshop', 'booking', 'sign-up'],
  content: {
    kind: 'form',
    definition: {
      title: 'Workshop sign-up',
      description:
        'Hands-on sessions on Tuesdays and Thursdays, one hour each. Pick the slot that suits you and we will send a calendar invite.',
      items: [
        {
          id: 'qslot001',
          kind: 'question',
          type: 'datetime',
          title: 'Choose a session',
          description:
            'Twelve seats per session. If yours is full, you will join its waitlist.',
          required: true,
          dateTime: {
            start: 'today',
            weekdays: [2, 4],
            from: '10:00',
            to: '16:00',
            step: 60,
            capacity: 12,
            waitlist: true,
          },
        },
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Full name',
          required: true,
        },
        {
          id: 'qemail01',
          kind: 'question',
          type: 'short',
          title: 'Email',
          description: 'Where we send the invite.',
          required: true,
          validation: { kind: 'email' },
        },
        {
          id: 'qlevel01',
          kind: 'question',
          type: 'choice',
          title: 'How familiar are you with the topic?',
          required: true,
          options: [
            { id: 'onew0001', label: 'New to it' },
            { id: 'osome001', label: 'I know the basics' },
            { id: 'oexpert1', label: 'I use it regularly' },
          ],
        },
        {
          id: 'qhope001',
          kind: 'question',
          type: 'paragraph',
          title: 'What would you like to get out of it?',
          required: false,
        },
        {
          id: 'qaccess1',
          kind: 'question',
          type: 'short',
          title: 'Accessibility needs',
          description: 'Anything that would help you take part fully.',
          required: false,
        },
      ],
      theme: { preset: 'berry', fonts: 'rounded' },
      settings: linkSettings(
        'You are booked in. Watch your inbox for a calendar invite, or a note if you are on the waitlist.',
        'Sign-ups are closed. Keep an eye out for the next round of workshops.',
      ),
    },
  },
};

const bugReport: TemplateSeed = {
  slug: 'bug-report',
  title: 'Bug Report',
  description:
    'A structured bug report: what happened, how to reproduce it and how bad it is. Blocking bugs get one extra page so the team can triage them first.',
  category: 'work/project-tracker',
  tags: ['form', 'bug', 'qa', 'support'],
  content: {
    kind: 'form',
    definition: {
      title: 'Report a bug',
      description:
        'Something not working? The more specific you are, the faster we can fix it.',
      items: [
        {
          id: 'qsumm001',
          kind: 'question',
          type: 'short',
          title: 'Summary',
          description: 'One line, for example "Export does nothing in Safari".',
          required: true,
        },
        {
          id: 'qwhere01',
          kind: 'question',
          type: 'short',
          title: 'Where did it happen?',
          description: 'The page, screen or feature.',
          required: true,
        },
        {
          id: 'qsteps01',
          kind: 'question',
          type: 'paragraph',
          title: 'Steps to reproduce',
          description: 'What you did, one step per line.',
          required: true,
        },
        {
          id: 'qexpect1',
          kind: 'question',
          type: 'paragraph',
          title: 'What did you expect, and what happened instead?',
          required: true,
        },
        {
          id: 'qdevice1',
          kind: 'question',
          type: 'short',
          title: 'Device and browser',
          description:
            'For example, "MacBook, Chrome 131" or "iPhone 15, app".',
          required: false,
        },
        {
          id: 'qshot001',
          kind: 'question',
          type: 'short',
          title: 'Link to a screenshot or recording',
          description: 'Often the quickest way to show us.',
          required: false,
          validation: { kind: 'url' },
        },
        {
          id: 'qsever01',
          kind: 'question',
          type: 'choice',
          title: 'How much is it affecting you?',
          required: true,
          options: [
            {
              id: 'oblock01',
              label: 'It blocks my work',
              goTo: { kind: 'section', sectionId: 'sblock01' },
            },
            {
              id: 'omajor01',
              label: 'It is broken, but I can work around it',
              goTo: { kind: 'submit' },
            },
            {
              id: 'ominor01',
              label: 'Minor or cosmetic',
              goTo: { kind: 'submit' },
            },
          ],
          branching: true,
        },
        {
          id: 'sblock01',
          kind: 'section',
          title: 'Help us triage it',
          description:
            'Blocking bugs are looked at first. Three quick questions.',
          next: { kind: 'submit' },
        },
        {
          id: 'qwho0001',
          kind: 'question',
          type: 'choice',
          title: 'Who is affected?',
          required: true,
          options: [
            { id: 'ojustme1', label: 'Just me' },
            { id: 'omyteam1', label: 'My team' },
            { id: 'oeveryo1', label: 'Everyone, as far as I can tell' },
          ],
        },
        {
          id: 'qsince01',
          kind: 'question',
          type: 'date',
          title: 'When did it start?',
          required: false,
        },
        {
          id: 'qcontac1',
          kind: 'question',
          type: 'short',
          title: 'Email for updates',
          description: 'We will write to you as soon as we know more.',
          required: true,
          validation: { kind: 'email' },
        },
      ],
      theme: { preset: 'charcoal' },
      settings: linkSettings(
        'Thanks, your report is in. Blocking bugs are triaged the same working day.',
        'Bug reports are not being collected here right now. Please contact support instead.',
      ),
    },
  },
};

const timeOffRequest: TemplateSeed = {
  slug: 'time-off-request',
  title: 'Time-off Request',
  description:
    'Request leave in one place: the type, the dates and a handover plan. Sick and bereavement leave skip the handover page, because nobody should have to plan cover then.',
  category: 'people/time-attendance',
  tags: ['form', 'leave', 'time-off', 'hr'],
  content: {
    kind: 'form',
    definition: {
      title: 'Time-off request',
      description:
        'Requests go to your manager, who will confirm within two working days.',
      items: [
        {
          id: 'qtype001',
          kind: 'question',
          type: 'choice',
          title: 'Type of leave',
          required: true,
          options: [
            {
              id: 'oannual1',
              label: 'Annual leave',
              goTo: { kind: 'section', sectionId: 'shandov1' },
            },
            {
              id: 'osick001',
              label: 'Sick leave',
              goTo: { kind: 'submit' },
            },
            {
              id: 'oparent1',
              label: 'Parental leave',
              goTo: { kind: 'section', sectionId: 'shandov1' },
            },
            {
              id: 'obereav1',
              label: 'Bereavement leave',
              goTo: { kind: 'submit' },
            },
            {
              id: 'ounpaid1',
              label: 'Unpaid leave',
              goTo: { kind: 'section', sectionId: 'shandov1' },
            },
            {
              id: 'oother01',
              label: 'Other',
              goTo: { kind: 'section', sectionId: 'shandov1' },
            },
          ],
          branching: true,
        },
        {
          id: 'qfirst01',
          kind: 'question',
          type: 'date',
          title: 'First day off',
          required: true,
        },
        {
          id: 'qlast001',
          kind: 'question',
          type: 'date',
          title: 'Last day off',
          description: 'Same as the first day if it is a single day.',
          required: true,
        },
        {
          id: 'qhalf001',
          kind: 'question',
          type: 'choice',
          title: 'Full or half days?',
          required: true,
          options: [
            { id: 'ofull001', label: 'Full days' },
            { id: 'ohalfst1', label: 'Starts with a half day' },
            { id: 'ohalfen1', label: 'Ends with a half day' },
          ],
        },
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Your name',
          required: true,
        },
        {
          id: 'qmanag01',
          kind: 'question',
          type: 'short',
          title: 'Your manager',
          required: true,
        },
        {
          id: 'shandov1',
          kind: 'section',
          title: 'Handover',
          description: 'So your work is covered while you are away.',
          next: { kind: 'submit' },
        },
        {
          id: 'qcover01',
          kind: 'question',
          type: 'short',
          title: 'Who will cover for you?',
          required: false,
        },
        {
          id: 'qhandnt1',
          kind: 'question',
          type: 'paragraph',
          title: 'Anything they need to know?',
          description: 'Open tasks, deadlines or people to keep in the loop.',
          required: false,
        },
        {
          id: 'qreach01',
          kind: 'question',
          type: 'choice',
          title: 'Can you be reached while away?',
          required: true,
          options: [
            { id: 'oreachno', label: 'No, please do not contact me' },
            { id: 'oreachur', label: 'Only for something urgent' },
          ],
        },
      ],
      theme: { preset: 'plain', accent: '#2F5D8A', background: 'tinted' },
      // Members only: a leave request names a person and may say they are
      // ill or bereaved, which is not for anyone holding a link. Not once
      // each — people take leave more than once.
      settings: {
        audience: 'members',
        oneResponsePerMember: false,
        accepting: true,
        confirmationMessage:
          'Your request has been sent. You will hear back from your manager within two working days.',
        closedMessage:
          'Time-off requests are not open here right now. Please ask your manager directly.',
      },
    },
  },
};

const volunteerSignUp: TemplateSeed = {
  slug: 'volunteer-sign-up',
  title: 'Volunteer Sign-up',
  description:
    'Recruit helpers for an event or a cause: how they would like to help and when they are free. Volunteers under 18 get a page for a parent or guardian.',
  category: 'personal/travel-events',
  tags: ['form', 'volunteer', 'sign-up', 'community'],
  content: {
    kind: 'form',
    definition: {
      title: 'Volunteer with us',
      description:
        'Thank you for offering your time. Tell us a little about yourself and we will be in touch with next steps.',
      items: [
        {
          id: 'qroles01',
          kind: 'question',
          type: 'checkboxes',
          title: 'What would you enjoy doing?',
          description: 'Select all that apply.',
          required: true,
          options: [
            { id: 'owelcom1', label: 'Welcoming guests' },
            { id: 'osetup01', label: 'Set-up and pack-down' },
            { id: 'ofood001', label: 'Food and drinks' },
            { id: 'ophoto01', label: 'Photos and social media' },
            { id: 'oanywhr1', label: 'Wherever I am needed' },
          ],
        },
        {
          id: 'qwhen001',
          kind: 'question',
          type: 'checkboxes',
          title: 'When are you free?',
          description: 'Select all that apply.',
          required: true,
          options: [
            { id: 'owkdaym1', label: 'Weekday mornings' },
            { id: 'owkdaye1', label: 'Weekday evenings' },
            { id: 'owkendm1', label: 'Weekend mornings' },
            { id: 'owkenda1', label: 'Weekend afternoons' },
          ],
        },
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Full name',
          required: true,
        },
        {
          id: 'qemail01',
          kind: 'question',
          type: 'short',
          title: 'Email',
          required: true,
          validation: { kind: 'email' },
        },
        {
          id: 'qphone01',
          kind: 'question',
          type: 'short',
          title: 'Phone',
          description: 'For last-minute changes on the day.',
          required: false,
        },
        {
          id: 'qage0001',
          kind: 'question',
          type: 'choice',
          title: 'Are you 18 or over?',
          required: true,
          options: [
            {
              id: 'oadult01',
              label: 'Yes',
              goTo: { kind: 'section', sectionId: 'shelp001' },
            },
            {
              id: 'ominor01',
              label: 'No, I am under 18',
              goTo: { kind: 'section', sectionId: 'sguard01' },
            },
          ],
          branching: true,
        },
        {
          id: 'sguard01',
          kind: 'section',
          title: 'Parent or guardian',
          description:
            'Volunteers under 18 need a parent or guardian to agree. We will contact them before your first shift.',
        },
        {
          id: 'qgname01',
          kind: 'question',
          type: 'short',
          title: "Parent or guardian's name",
          required: true,
        },
        {
          id: 'qgemail1',
          kind: 'question',
          type: 'short',
          title: "Parent or guardian's email",
          required: true,
          validation: { kind: 'email' },
        },
        {
          id: 'shelp001',
          kind: 'section',
          title: 'Almost done',
        },
        {
          id: 'qbefore1',
          kind: 'question',
          type: 'choice',
          title: 'Have you volunteered with us before?',
          required: false,
          options: [
            { id: 'ofirst01', label: 'No, this is my first time' },
            { id: 'oreturn1', label: 'Yes' },
          ],
        },
        {
          id: 'qknow001',
          kind: 'question',
          type: 'paragraph',
          title: 'Anything we should know?',
          description: 'Skills, access needs or questions for us.',
          required: false,
        },
      ],
      theme: { preset: 'leaf', fonts: 'rounded', background: 'tinted' },
      settings: linkSettings(
        'Thank you for signing up. We will email you about shifts and a short welcome briefing.',
        'We have all the volunteers we need for now. Thank you for offering your time.',
      ),
    },
  },
};

/** This file's templates, in gallery order — `../index.ts` concatenates them. */
export const seeds: TemplateSeed[] = [
  celebrationRsvp,
  jobApplication,
  trainingFeedback,
  npsSurvey,
  workshopSignUp,
  bugReport,
  timeOffRequest,
  volunteerSignUp,
];
