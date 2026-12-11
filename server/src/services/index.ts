import contentTypeSchema from './content-type-schema';
import slug from './slug';
import validate from './validate';
import openai from './openai';
import create from './create';
import normalize from './normalize';
import aiPageGenerator from './ai-page-generator';
import translate from './translate';

export default {
  'content-type-schema': contentTypeSchema,
  slug,
  validate,
  openai,
  create,
  normalize,
  'ai-page-generator': aiPageGenerator,
  translate,
};
