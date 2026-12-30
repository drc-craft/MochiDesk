const greetings = {
  classic: [['嘿，来碰个爪！', '快看，咱俩碰头啦！'], ['啪！接住啦！', '嘿嘿，正想找你呢！']],
  aloof: [['路过，顺便看看你。', '别挤，给你留了位置。'], ['哼，来得正好。', '我才没在等你。']],
  focus: [['一起安静坐会儿？', '这边空着，来坐。'], ['嗯，我把声音调小。', '好，咱们一起看。']],
  relaxed: [['来晒晒太阳呀。', '要不要一起发呆？'], ['好呀，借我靠一会儿。', '挪半步，咱俩都能躺。']],
};

export function greetingFor(preset: string, reply: boolean, random = Math.random()) {
  const key = Object.hasOwn(greetings, preset) ? preset as keyof typeof greetings : 'classic';
  const choices = greetings[key][reply ? 1 : 0];
  return choices[Math.floor(random * choices.length)];
}
