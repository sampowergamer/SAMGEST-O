import runtime from '../../server/runtime.cjs';
export default async function run(request, context) {
  return runtime.handler('webhook')(request, context);
}
