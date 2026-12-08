-- タスクの開始日(ガントの棒の左端)。なくてもよい。ないときの棒は、作った日から期限まで
ALTER TABLE tasks ADD COLUMN start_date TEXT CHECK (start_date IS date(start_date));
