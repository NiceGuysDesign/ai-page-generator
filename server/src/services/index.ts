import contentTypeSchema from './content-type-schema';
import slug from './slug';
import validate from './validate';
import openai from './openai';
import create from './create';
import normalize from './normalize';
import aiPageGenerator from './ai-page-generator';
import translate from './translate';
import chatAgent from '../chat/agent';
import chatContent from '../chat/content';
import chatConversations from '../chat/conversations';
import chatProposals from '../chat/proposals';

export default {
  'content-type-schema': contentTypeSchema,
  slug,
  validate,
  openai,
  create,
  normalize,
  'ai-page-generator': aiPageGenerator,
  translate,
  'chat-agent': chatAgent,
  'chat-content': chatContent,
  'chat-conversations': chatConversations,
  'chat-proposals': chatProposals,
};
